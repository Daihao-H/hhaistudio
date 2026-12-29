/**
 * The inspector: what is selected right now, read as a properties panel and adjusted as in an editor.
 *
 * One property model wherever a thing is: a whole clip on the timeline (a video, a still, a page), a layer inside a
 * page on the picture, several of either, and the film itself when nothing is selected. The same sections in the
 * task categories — position and size, crop and fill, appearance, adjustments, effects,
 * timing, sound, and the raw CSS under Advanced — each with the same controls (inspector-fields) over
 * the same standard CSS (inspector-look, lib/clip-look). What is written is a clip's `style` (film.html), a layer's
 * override (`overrides`), or a clip's own attributes (`at`, `src`'s fragment, `speed`, `volume`, `class`): nothing
 * film.html does not already say.
 *
 * A write takes a round trip and a repaint of the film, so every field **paints first, then writes**: while a value
 * is dragged or typed only the picture changes; letting go, Enter or leaving the field commits. A refused write
 * paints the old value back — the picture must never keep a look the film does not have — and the reason shows in a
 * banner.
 */
import * as React from 'react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowRightToLine,
  Check, CircleAlert, Copy, Diamond, Gauge, Link2, Maximize2, MessageSquarePlus, MousePointerClick,
  MoveHorizontal, Plus, Replace, RotateCcw, Scissors, Unlink2, X,
} from 'lucide-react';

import {
  FILM_DEFAULT_STAGE, FILM_SPEED_MAX, FILM_SPEED_MIN, filmClipKind, filmGainDbToVolume, filmSrcIsStill, filmVolumeToGainDb,
  parseFilmDocLoc, type FilmOverride,
} from '@/lib/film';
import type { MediaKind } from '@/lib/effects/model.ts';
import { useT } from '@/i18n';
import { channelSecondsOf, channelValueAt, filmSecondsOf, motionChannels, volumeChannelOf, type KeyframeChannel } from '@/lib/keyframe-model';
import { setKeyframeSelection } from '@/lib/keyframe-selection';
import { firstVolumePoints, volumeTailBlocked } from '@/lib/param-keyframe';
import { KeyframeDiamond, type ParamKeyframeHost } from './KeyframeDiamond';
import { groupDragged, wrapDeg, type GroupDrag } from '@/lib/stage-gesture';
import {
  compactScale, isSvgTextTag, scalePair, sourceLocBare,
  type MgBox, type MgTransform, type NodeOverride, type OverridePivot, type StageElement, type StageElementStyle, type StageGeometry,
} from '@/lib/stage-types';
import {
  OVERRIDE_ANIM_CHANNELS, type OverrideAnim, type OverrideAnimChannel, type OverrideAnimChannelData,
  type OverrideAnimEasing, type OverrideAnimKey, type OverrideGeometry,
} from '@/lib/film-overrides';
import { plainClipRefusal, type ClipEdit } from '@/lib/film-clip-edits';
import {
  ATTR_MAX_COUNT, ATTR_MAX_VALUE, attrPatch, isEditableAttrKey, isEditableAttrValue, mergedAttrRows,
} from '@/lib/element-attributes';
import { clipFieldPart, clipFields, compactBox, transformOf } from '@/lib/stage-clip';
import { fitBoxFor, fitModeOf, writtenFitBox } from '@/lib/clip-fit';
import type { TimelineBlock } from '@/lib/timeline-layout';
import type { EditPointTransition } from '@/lib/timeline/transition-edit';
import { editsForMoves } from '@/lib/timeline-drag';
import { dbToVolume, VOLUME_DB_MAX, VOLUME_DB_MIN, volumeToDb } from '@/lib/loudness';
import { useTimelinePrefs } from '@/lib/timeline-prefs';
import { formatTimecode, FRAME_RATES, timecodeFps, useTimecodeFps } from '@/lib/timecode';
import { MenuSelect } from './MenuSelect';
import { CANVAS_SIDE, canvasSide, originalShape, shaped } from '@/lib/canvas-fit';
import { filmFrameOf, filmFrameRatio, type FilmFrameId } from '@/lib/film-frame';
import { CANVAS_RATIOS, canvasRatioLabel } from './FramePicker';
import { declared, withDeclarations, type ClipLook } from '@/lib/clip-look';
import { Tooltip } from './Tooltip';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import {
  ICON, MIXED, NumField, Row, RotateGlyph, Section, SectionAction, Segmented, SliderField, SubLabel,
  useTimeUnit, type FieldApply, type Mixed,
} from './inspector-fields';
import { SPEED_STOPS, curveSourceAtTime, curveWindow, exactSpeed, lengthAtSpeed, roundSpeed, sliderKeyPosition, speedAtPosition, speedPosition } from '@/lib/clip-speed';
import { SpeedCurveField } from './SpeedCurveField';
import { TimeRemapField } from './TimeRemapField';
import { cropTimeRemap, type ClipTimeRemap } from '../../../../src/time-remap.mjs';
import { timeRemapClipEdits, timeRemapForBlock } from '@/lib/time-remap-edits';
import { reverseNextRemap, reversedNow } from '@/lib/time-remap-actions';
import { timeRemapPasteOutTime } from '@/lib/time-remap-actions';
import { speedText } from '@/lib/playback-speed';
import {
  AdjustSection, AdvancedSection, AppearanceSection, CropSection, EffectsSection, FillSection, FilterSection, MaskSection, NEUTRAL, StrokeSection,
  TypographySection, camelOf,
  isNeutral, kebabOf, rawDeclarations,
} from './inspector-look';
import { makeLook, type Look, type LookRead, type LookSet } from '@/lib/look';
import type { MaskSession } from '@/lib/stage-mask';
import type { MaskShape } from '@/lib/clip-mask';
import { MAX_CLIP_FADE_MS, manualAfter, type FadeMs } from '@/lib/clip-fade';
import type { FoundKind } from '@/lib/transitions';
import { PictureInput, PropertiesSection, type PropsHost } from './PropertiesSection';
import { TextInspector } from './TextInspector';
import { isFilterLayer, isTextClip } from '@/lib/library';
import { FilterLayerSection } from './FilterLayerSection';
import { EffectChainPanel, type FxPanelActions } from './effects/EffectChainPanel';
import { AudioFxChain } from './AudioFxChain';
import { chartOf, withChartAttrs } from '@/lib/chart/clip-binding';
import { ChartEditorPanel } from './library/chart/ChartEditorPanel';
import { propOf, withProp, withoutProp, type ComponentProp } from '@/lib/component-props';
import { layerTarget } from '@/lib/stage-layers';
import type { StagePictureActions } from './stage-menu';
import { InspectorCategory, InspectorEditable, InspectorReadOnly, InspectorWorkspace } from './InspectorWorkspace';
import type { MotionBlur } from '@/api';

/** A change of a layer's words (kept as its `text` override). `expect` is what it said before: painted back on refusal. */
export type StageTextEdit = {
  loc: string;
  value: string;
  expect: string;
};

/** Why a text change was refused. */
export type StageEditFailure = {
  error: string;
};

/** A text edit made in place on the picture was refused. `seq` goes up by one each time. */
export type InlineTextFailure = { loc: string; value: string; failure: StageEditFailure; seq: number };

/** A page clip's in-page changes (film.html `overrides`), and the selectors among them its page no longer has. */
export type PageChanges = { list: readonly FilmOverride[]; lost: readonly string[]; own?: readonly FilmOverride[] };

/** The film as the panel shows it when nothing is selected. */
export type FilmSummary = {
  /** The film's name (the project's). */
  title?: string;
  durationMs: number;
  tracks: number;
  clips: number;
  /** Nothing made yet: the stage itself may change shape. */
  empty: boolean;
  /** Each track's name (V2, V1, A1; see filmTrackBadges), by its place in film.html. */
  badges?: readonly string[];
};

/** Several layers' overrides written at once (one write, one undo step). */
export type LayerEdit = { element: StageElement; patch: OverrideGeometry | null };

type T = ReturnType<typeof useT>;

/** The AI music editor, supplied by the editor (it owns the project path and playback); null when the clip has none. */
export type MusicEditSection = (
  block: TimelineBlock,
  clip: Readonly<Record<string, unknown>>,
  commit: (edits: ClipEdit[]) => Promise<string | null>,
) => React.ReactNode;

/** `NodeOverride` as the stage will report it once P1A's `src` / `anim` reach it; kept here so this panel needs no data-layer change. */
type EditableOverride = NodeOverride & {
  src?: string;
  anim?: OverrideAnim;
};

/* ───────────────────────────── skin ───────────────────────────── */

const PANE = 'relative flex min-h-0 min-w-0 flex-col overflow-hidden';

type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

const PIVOT_CENTER: OverridePivot = { hx: 0, hy: 0 };
const PIVOT_TOP_LEFT: OverridePivot = { hx: -1, hy: -1 };

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round1 = (n: number) => Math.round(n * 10) / 10;
/** How far off the stage a place or a size may be typed (px): far past any stage, short of where CSS loses digits. */
const COORD_LIMIT = 100_000;

/**
 * The section id of 变速 (speed, time remap, the speed curve). It is what decides the tab the section lands on: it has no
 * entry in `lib/inspector-sections.ts`, so `inspectorTabForSection` falls back to `properties` and the controls stay on
 * the 属性 page. Moving them to another page — or adding a speed keyframe track beside them — means changing this
 * constant and the mapping table together; changing only one leaves the section on the old page.
 */
export const TIMING_SECTION_ID = 'timing';

/* ───────────────────────────── the panel ───────────────────────────── */

/**
 * A field is half edited (typed, not yet left) and the hand goes to pick something else on the picture: that field
 * has to commit first, then the selection may change. Otherwise the stage changes the selection on pointerdown, the
 * panel re-renders for the new layer, and the field is either unmounted (no blur, the edit is lost) or blurs and
 * writes to the new layer's place.
 *
 * Listening on window in the capture phase runs before anything on the stage, while the selection is still the old one.
 */
function useCommitBeforeLeaving(): void {
  React.useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const focus = document.activeElement as HTMLElement | null;
      if (!focus?.closest('[data-film-inspector]') || !/^(INPUT|TEXTAREA)$/.test(focus.tagName)) return;
      if ((e.target as Element | null)?.closest?.('[data-film-inspector]')) return;
      focus.blur();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);
}

type MotionBlurControls = { value?: MotionBlur; onChange: (value: MotionBlur) => Promise<void> };

export const FilmInspector = React.memo(function FilmInspector({
  element,
  clips,
  mainTrack,
  speedFloorOf,
  onEditClips,
  width,
  onEditStyle,
  onEditSimilar,
  countSimilar,
  onPreviewStyle,
  onEditText,
  onPreviewText,
  geometry,
  inlineTextFailure,
  onEditOverride,
  onPreviewOverride,
  onSelectParent,
  onSelectClip,
  onPreviewClip,
  onPreviewRemap,
  pageChangesOf,
  replaceEntries,
  templateSection,
  motionSection,
  musicEditSection,
  clipLookOf,
  onPreviewLook,
  fxClipOf,
  fxActions,
  stage,
  onStartCrop,
  onEditMask,
  maskAsk,
  onMaskAsked,
  film,
  onCanvas,
  onCanvasPreview,
  canvasDraft,
  canvasOriginal,
  layers,
  onEditLayers,
  onPlaceLayers,
  locked = false,
  rate,
  exportMotionBlur,
  fades,
  manuals,
  curves,
  transition,
  transitions,
  propsHostOf,
  pictures,
  layerProps,
  playheadMs,
  paramKeyframes,
  generatorSection,
}: {
  element: StageElement | null;
  /** The clips selected on the timeline. A layer picked on the picture wins: one selection at a time. */
  clips?: readonly TimelineBlock[];
  /** The main track's film.html index (timeline-edit mainTrackOf): the magnet acts there alone. */
  mainTrack?: number | null;
  /**
   * How slow a clip's speed can go without the magnet (timeline-edit slowestSpeed): it and the clips linked to it each
   * stop at the clip after them. 0 when nothing stops it.
   */
  speedFloorOf?: (block: TimelineBlock) => number;
  /** Writes clip properties, through the same queue as dragging on the timeline. Resolves to an error when refused. */
  onEditClips?: (edits: ClipEdit[]) => Promise<string | null>;
  /** The pane's width (dragged at the divider beside the viewer). */
  width: number;
  /** Film time, used as the local output cursor when pasting remap keyframes inside this clip. */
  playheadMs?: number;
  exportMotionBlur?: MotionBlurControls | null;
  /** Writes a style. Resolves to an error when refused (the panel then paints the old value back). */
  onEditStyle: (loc: string, patch: StageElementStyle) => Promise<string | null>;
  /** A style for every layer like this one (its tag and classes) in the film's pages: "All like it". */
  onEditSimilar?: (element: StageElement, patch: StageElementStyle) => Promise<string | null>;
  /** How many page clips "All like it" reaches. */
  countSimilar?: (element: StageElement) => Promise<number>;
  /** Paints a style on the picture without writing it. */
  onPreviewStyle: (loc: string, patch: StageElementStyle) => void;
  onEditText: (edit: StageTextEdit) => Promise<StageEditFailure | null>;
  /** Paints the words as they are typed (written on blur, see TextSection). */
  onPreviewText?: (loc: string, value: string) => void;
  /** Where the thing in hand is on the stage now (stage px, reported by the stage). */
  geometry?: StageGeometry | null;
  inlineTextFailure?: InlineTextFailure | null;
  /** Writes a layer's offset / scale / rotation / style override. `null` resets it. */
  onEditOverride?: (
    element: StageElement,
    patch: OverrideGeometry | null,
    allCopies: boolean,
    pivot?: OverridePivot,
  ) => Promise<string | null>;
  /** Paints an override without writing it. `pivot`: the point that stays put while scaling or turning. */
  onPreviewOverride?: (loc: string, g: NodeOverride, pivot?: OverridePivot) => void;
  /** Breadcrumb: select an outer layer (in the same clip), or the whole clip. */
  onSelectParent?: (loc: string, clipLoc?: string) => void;
  onSelectClip?: (clipLoc: string) => void;
  /** Moves the clip on the picture while its transform numbers are dragged (nothing written); null puts it back. */
  onPreviewClip?: (clipLoc: string, patch: Partial<MgTransform> | null) => void;
  /** Paints a draft time-remap curve in the player without writing it; null restores the stored film. */
  onPreviewRemap?: (clipLoc: string, remap: ClipTimeRemap | null) => void;
  /** A page clip's in-page changes (film.html `overrides`) and which of them its page no longer has. */
  pageChangesOf?: (clipLoc: string) => PageChanges | null;
  /** What can take a clip's place (the project's files, one from this computer): the clip's Replace button. */
  replaceEntries?: (block: TimelineBlock) => ContextMenuEntry[];
  /** The template of the library the picked clips all belong to, shown first (TemplateSection); null when they are not one template's. */
  templateSection?: (blocks: readonly TimelineBlock[]) => React.ReactNode;
  /** A clip's animation: how it comes in, goes out, moves while shown (ClipMotionSection); null when it takes none. */
  motionSection?: (block: TimelineBlock) => React.ReactNode;
  /** AI Music Editor for one sound clip: the panel lives in ProjectView (it needs the project path and playback). */
  musicEditSection?: MusicEditSection;
  /** A clip's own CSS and `class` in film.html and how it looks now (see clip-look): its look sections read them. */
  clipLookOf?: (clipLoc: string) => { css: string; look: ClipLook | null; cls?: string } | null;
  /** Shows a clip in CSS not kept yet while a look value is dragged (null: its own again). */
  onPreviewLook?: (clipLoc: string, css: string | null) => void;
  /** The document clip behind a film.html location, for the fixed-effect cards. */
  fxClipOf?: (loc: string) => Readonly<Record<string, unknown>> | null;
  /** The FX state bridge supplied by useFilm; absent when the inspector is read-only. */
  fxActions?: FxPanelActions;
  /** The film's stage (for a clip's place when it is not on screen). */
  stage?: { w: number; h: number } | null;
  /** Crop & fill's Crop button: the picture's crop on the picture itself. */
  onStartCrop?: () => void;
  /** The Mask section's "Edit on picture": the mask's handles over the thing in hand (null: none). */
  onEditMask?: (session: MaskSession | null) => void;
  /** A mask shape picked on the picture for clip `clipLoc`: its Mask section puts it on, then says so. */
  maskAsk?: { shape: MaskShape | 'none'; clipLoc: string; n: number } | null;
  onMaskAsked?: () => void;
  /** The film when nothing is selected. */
  film?: FilmSummary | null;
  /** The canvas: a shape (the editor grows it around the film), or a size typed. */
  onCanvas?: (next: FilmFrameId, size?: { w: number; h: number }) => void;
  /** Show the canvas at a size not kept yet, as its width or height is dragged (null: as it is again). */
  onCanvasPreview?: (size: { w: number; h: number } | null) => void;
  /** That size, while it is shown. */
  canvasDraft?: { w: number; h: number } | null;
  /** The first picture's own size: the canvas's "Original" shape. None: nothing to fit to yet. */
  canvasOriginal?: { w: number; h: number } | null;
  /** Several layers selected on the picture, and how to write them at once. */
  layers?: readonly StageElement[];
  onEditLayers?: (list: LayerEdit[]) => Promise<string | null>;
  /** Several layers' bounds typed: moved or scaled together on the picture (FilmStageControl.placeLayers). */
  onPlaceLayers?: (to: { x?: number; y?: number; w?: number; h?: number }) => void;
  /** What is selected is on a locked track: shown, not changed (its fields are off, and say why). */
  locked?: boolean;
  /** The project's frame rate (the film's panel): its value, whether it was taken from the footage, and a new one. */
  rate?: { fps: number; fromFootage: boolean; onChange: (fps: number) => void } | null;
  /** Each clip's fades, ms (clip id → [in, out]): the Fades section's values. */
  fades?: ReadonlyMap<string, FadeMs>;
  /** Which side of each fade the author set: a value typed here keeps the other side as it was, as the handles do. */
  manuals?: ReadonlyMap<string, readonly [boolean, boolean]>;
  /** Each clip's authored ramp tensions `[in, out]` (−1…1): the Fades section's curve values, beside its fades. */
  curves?: ReadonlyMap<string, readonly [number, number]>;
  /** The transition picked on the timeline (no clip selected): its kind and length, made longer or taken away here. */
  transition?: TransitionPick | null;
  /**
   * Every transition on the film (M2-3's `transitionsOf`), for the effect catalogue's transitions group: a card says
   * how many cuts already carry its kind. Read only — a transition is written from the timeline, not from the inspector.
   */
  transitions?: readonly EditPointTransition[];
  /** A page clip's properties (PropertiesSection): read from its page, written as its overrides and its data-props. */
  propsHostOf?: (block: TimelineBlock) => PropsHost | null;
  /** Another file in the place of a picture inside a page (a layer's Picture section). */
  pictures?: StagePictureActions;
  /** A layer made a property of its clip (◇ beside its words, its picture, its showing). */
  layerProps?: LayerPropsActions;
  /**
   * The film's keyframes for the parameter rows' diamonds: the clip behind a location, the film's `@keyframes`, the
   * playhead and one undoable write. Absent: the rows show their numbers alone (no diamond).
   */
  paramKeyframes?: ParamKeyframeHost;
  /**
   * 检查器「生成」分类（程序化影片 / Bloodshot，GeneratorSection）：模板、画质、参数，渲完直接进时间轴。
   * 由 ProjectView 造好传进来 —— 它才有工程 id、播放头与 addMedia；没有选中片段时（FilmPanel）与选中片段时
   * （ClipPanel）都挂，所以这一分类一直在。null：不装配（如关闭此能力的构建）。
   */
  generatorSection?: React.ReactNode;
}) {
  const t = useT();
  useCommitBeforeLeaving();
  /* frames are counted at the project's rate: the panel shows them anew when it changes */
  useTimecodeFps();
  const layer = element && element.kind !== 'clip' ? element : null;
  const clip = !layer && clips?.length === 1 ? clips[0]! : null;
  const many = !layer && clips && clips.length > 1 ? clips : null;
  const stageSize = stage ?? FILM_DEFAULT_STAGE;

  return (
    <InspectorReadOnly.Provider value={locked && Boolean(layer || clip || many)}>
      <div
        data-film-inspector
        className={`${PANE} flex-1 bg-[var(--bg-panel)]`}
        style={{ width }}
      >
        {layer ? (
          <LayerPanel
            key={`${layer.loc}|${layer.clipLoc ?? ''}`}
            element={layer}
            geometry={geometry}
            inlineTextFailure={inlineTextFailure}
            onEditStyle={onEditStyle}
            {...(onEditSimilar ? { onEditSimilar } : {})}
            {...(countSimilar ? { countSimilar } : {})}
            onPreviewStyle={onPreviewStyle}
            onEditText={onEditText}
            onPreviewText={onPreviewText}
            onEditOverride={onEditOverride}
            onPreviewOverride={onPreviewOverride}
            onSelectParent={onSelectParent}
            onSelectClip={onSelectClip}
            {...(onEditMask ? { onEditMask } : {})}
            {...(pictures ? { pictures } : {})}
            {...(layerProps ? { layerProps } : {})}
          />
        ) : clip ? (
          <ClipPanel
            key={clip.clipId ?? clip.id}
            block={clip}
            onMain={mainTrack != null && parseFilmDocLoc(clip.loc ?? '')?.track === mainTrack}
            {...(speedFloorOf ? { speedFloor: speedFloorOf(clip) } : {})}
            geometry={geometry && geometry.kind === 'clip' && geometry.loc === clip.loc ? geometry : null}
            onEdit={onEditClips}
            onPreviewClip={onPreviewClip}
            {...(onPreviewRemap ? { onPreviewRemap } : {})}
            {...(pageChangesOf ? { pageChangesOf } : {})}
            {...(replaceEntries ? { replaceEntries } : {})}
            {...(templateSection ? { templateSection } : {})}
            {...(motionSection ? { motionSection } : {})}
            {...(musicEditSection ? { musicEditSection } : {})}
            {...(clipLookOf ? { clipLookOf } : {})}
            {...(onPreviewLook ? { onPreviewLook } : {})}
            {...(fxClipOf ? { fxClipOf } : {})}
            {...(fxActions ? { fxActions } : {})}
            {...(onStartCrop ? { onStartCrop } : {})}
            {...(onEditMask ? { onEditMask } : {})}
            {...(maskAsk && maskAsk.clipLoc === clip.loc ? { maskAsk } : {})}
            {...(onMaskAsked ? { onMaskAsked } : {})}
            {...(paramKeyframes ? { paramKeyframes } : {})}
            badges={film?.badges}
            stage={stageSize}
            {...(playheadMs != null ? { playheadMs } : {})}
            {...(fades ? { fades } : {})}
            {...(manuals ? { manuals } : {})}
            {...(curves ? { curves } : {})}
            {...(propsHostOf ? { propsHostOf } : {})}
            {...(transitions ? { transitions } : {})}
            {...(generatorSection ? { generatorSection } : {})}
          />
        ) : many ? (
          <MultiClipPanel
            blocks={many}
            onEdit={onEditClips}
            stage={stageSize}
            {...(fades ? { fades } : {})}
            {...(manuals ? { manuals } : {})}
            {...(curves ? { curves } : {})}
            {...(clipLookOf ? { clipLookOf } : {})}
            {...(onPreviewLook ? { onPreviewLook } : {})}
            {...(templateSection ? { templateSection } : {})}
          />
        ) : transition ? (
          <TransitionPanel t={t} pick={transition} />
        ) : geometry?.kind === 'group' && geometry.group ? (
          <GroupPanel geometry={geometry} group={geometry.group} layers={layers} onEditLayers={onEditLayers} {...(onPlaceLayers ? { onPlace: onPlaceLayers } : {})} t={t} />
        ) : (
          <FilmPanel t={t} stage={stageSize} draft={canvasDraft} film={film ?? null} onCanvas={onCanvas} onCanvasPreview={onCanvasPreview} original={canvasOriginal ?? null} rate={rate ?? null} exportMotionBlur={exportMotionBlur} {...(generatorSection ? { generatorSection } : {})} />
        )}
      </div>
    </InspectorReadOnly.Provider>
  );
});

/* ───────────────────────────── nothing selected: the film ───────────────────────────── */


/** Even sizes: H.264 samples chroma in 2×2 blocks and refuses odd dimensions (as film-frame does). */

/**
 * For a film that has clips: the canvas changes here, and laying the film out again for it is the agent's. The words
 * that ask for it, with the canvas as it is now, to copy into the chat.
 */
function RedesignHint({ t, stage }: { t: T; stage: { w: number; h: number } }) {
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const shape = filmFrameOf(stage);
  const ask = t('inspector.redesignAsk').replace('{ratio}', shape === 'native' ? `${stage.w}:${stage.h}` : shape).replace('{size}', `${stage.w}×${stage.h}`);
  React.useEffect(() => { setCopied(false); }, [ask]);
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex h-7 items-center gap-1.5 self-start rounded-[6px] px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <MessageSquarePlus size={12} />
        {t('inspector.redesignOpen')}
      </button>
      {open ? (
        <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] p-2.5">
          <p className="text-[11px] leading-[15px] text-[var(--text-muted)]">{t('inspector.redesignBody')}</p>
          <p className="select-text rounded-[6px] bg-[var(--bg-panel)] px-2 py-1.5 text-[11px] leading-[16px] text-[var(--text)]">{ask}</p>
          <button type="button"
            onClick={() => { void navigator.clipboard?.writeText(ask).then(() => setCopied(true), () => {}); }}
            className="flex h-7 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--primary)] text-[11px] font-medium text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)]">
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {t(copied ? 'inspector.redesignCopied' : 'inspector.redesignCopy')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The film itself: its name, its stage and shape, how long it is, what is in it. Picking a shape changes the canvas
 * itself, at any time, as an image editor's canvas size: the film is scaled whole into it, centered; laying the film
 * out again for it is the agent's (RedesignHint). "Original" takes the shape of the first picture.
 */
function FilmPanel({
  t, stage: kept, draft, film, onCanvas, onCanvasPreview, original, rate, exportMotionBlur, generatorSection,
}: {
  t: T;
  stage: { w: number; h: number };
  /** The canvas size shown while W or H is dragged, not kept yet. */
  draft?: { w: number; h: number } | null;
  film: FilmSummary | null;
  onCanvas?: (next: FilmFrameId, size?: { w: number; h: number }) => void;
  onCanvasPreview?: (size: { w: number; h: number } | null) => void;
  original: { w: number; h: number } | null;
  rate: { fps: number; fromFootage: boolean; onChange: (fps: number) => void } | null;
  exportMotionBlur?: MotionBlurControls | null;
  /** 检查器「生成」分类（程序化影片）：没有选中片段时也能新建一条，渲完直接进时间轴 */
  generatorSection?: React.ReactNode;
}) {
  const canvas = Boolean(onCanvas);
  /* what the picture shows: the size being dragged, else the film's */
  const stage = draft ?? kept;
  const placed = Boolean(film && !film.empty);
  const preset = CANVAS_RATIOS.find((r) => shaped(stage, filmFrameRatio(r.id, stage)));
  const { frame: fit, current: isFit } = originalShape(stage, original);
  const [savingSampling, setSavingSampling] = React.useState<MotionBlur | null>(null);
  const sampling = savingSampling ?? exportMotionBlur?.value ?? { enabled: false, samples: 8, shutter: 0.5 };
  const saveSampling = (value: MotionBlur) => {
    if (!exportMotionBlur || savingSampling) return;
    setSavingSampling(value);
    void exportMotionBlur.onChange(value).finally(() => setSavingSampling(null));
  };
  const setSize = (w: number, h: number) => {
    const size = { w, h };
    if (size.w === kept.w && size.h === kept.h) { onCanvasPreview?.(null); return; }
    onCanvas?.(filmFrameOf(size), size);
  };
  const info = (label: string, value: string) => (
    <div className="flex h-6 items-center justify-between gap-2 text-[11px]">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="tabular-nums text-[var(--text)]">{value}</span>
    </div>
  );
  return (
    <InspectorWorkspace kind="film">
      <Section id="film-stage" title={t('inspector.stage')}>
        {canvas ? (
          <MenuSelect
            label={t('inspector.stageShape')}
            value={isFit ? 'original' : preset?.id ?? 'custom'}
            groups={[
              {
                choices: [
                  ...(fit ? [{ value: 'original', label: t('viewer.ratioOriginal') }] : []),
                  ...(preset || isFit ? [] : [{ value: 'custom', label: t('viewer.frameCustom') }]),
                ],
              },
              { choices: CANVAS_RATIOS.filter((r) => r.group === 'wide').map((r) => ({ value: r.id, label: canvasRatioLabel(t, r) })) },
              { choices: CANVAS_RATIOS.filter((r) => r.group === 'tall').map((r) => ({ value: r.id, label: canvasRatioLabel(t, r) })) },
            ].filter((g) => g.choices.length)}
            onPick={(id) => {
              if (id === 'original') { if (fit) onCanvas?.(fit); } else if (id !== 'custom') onCanvas?.(id as FilmFrameId);
            }}
          />
        ) : null}
        <Row>
          {/* dragged, the canvas changes on the picture as the mark moves; kept when it is let go */}
          <NumField label={t('inspector.width')} prefix="W" value={stage.w} unit="px" step={8} min={CANVAS_SIDE.min} max={CANVAS_SIDE.max} disabled={!canvas}
            onCommit={(w) => setSize(canvasSide(w, kept.h), kept.h)} onPreview={(w) => onCanvasPreview?.({ w: canvasSide(w, kept.h), h: kept.h })} onRevert={() => onCanvasPreview?.(null)} />
          <NumField label={t('inspector.height')} prefix="H" value={stage.h} unit="px" step={8} min={CANVAS_SIDE.min} max={CANVAS_SIDE.max} disabled={!canvas}
            onCommit={(h) => setSize(kept.w, canvasSide(h, kept.w))} onPreview={(h) => onCanvasPreview?.({ w: kept.w, h: canvasSide(h, kept.w) })} onRevert={() => onCanvasPreview?.(null)} />
        </Row>
        {/* with clips: the words that ask the agent to lay the film out again for this canvas */}
        {placed ? <RedesignHint t={t} stage={stage} /> : null}
      </Section>
      {rate ? (
        <Section id="film-rate" title={t('inspector.frameRate')}>
          <MenuSelect
            label={t('inspector.frameRate')}
            value={String(rate.fps)}
            groups={[{ choices: FRAME_RATES.map((r) => ({ value: String(r), label: `${r} fps` })) }]}
            onPick={(v) => rate.onChange(Number(v))}
          />
          <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t(rate.fromFootage ? 'inspector.frameRateFootage' : 'inspector.frameRateNote')}</p>
        </Section>
      ) : null}
      {exportMotionBlur ? (
        <Section id="export-motion-blur" title={t('inspector.exportMotionBlur')}>
          <button type="button" role="switch" aria-checked={sampling.enabled} disabled={Boolean(savingSampling)}
            className="flex items-center justify-between gap-2 text-[11px] text-[var(--text)]"
            onClick={() => saveSampling({ ...sampling, enabled: !sampling.enabled })}>
            {t('inspector.motionBlurEnabled')}
            <span aria-hidden className={`relative h-4 w-7 rounded-full ${sampling.enabled ? 'bg-[var(--switch-on)]' : 'bg-[var(--bg-field)] ring-1 ring-inset ring-[var(--border)]'}`}>
              <span className={`absolute top-[3px] h-2.5 w-2.5 rounded-full transition-all ${sampling.enabled ? 'left-[15px] bg-white' : 'left-[3px] bg-[var(--text-faint)]'}`} />
            </span>
          </button>
          {sampling.enabled ? <>
            <NumField word label={t('inspector.motionSamples')} value={sampling.samples} min={2} max={64} disabled={Boolean(savingSampling)}
              onCommit={(samples) => saveSampling({ ...sampling, samples: Math.round(samples) })} />
            <NumField word label={t('inspector.motionShutter')} value={sampling.shutter} min={0} max={1} step={0.05} disabled={Boolean(savingSampling)}
              onCommit={(shutter) => saveSampling({ ...sampling, shutter })} />
          </> : null}
          <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t('inspector.exportMotionBlurNote')}</p>
        </Section>
      ) : null}
      {film ? (
        <Section id="film-info" title={t('inspector.filmInfo')}>
          <div className="flex flex-col">
            {info(t('inspector.duration'), formatTimecode(film.durationMs))}
            {info(t('inspector.tracks'), String(film.tracks))}
            {info(t('inspector.clipsCount'), String(film.clips))}
          </div>
        </Section>
      ) : null}
      {/* 生成（程序化影片）：没有选中片段时也能新建，渲完进时间轴 */}
      {generatorSection}
      <InspectorCategory tab="properties"><div className="flex flex-col items-center px-6 pt-8 text-center">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-field)] text-[var(--text-muted)]">
          <MousePointerClick size={15} strokeWidth={1.75} />
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('inspector.empty')}</p>
      </div></InspectorCategory>
    </InspectorWorkspace>
  );
}

/* ───────────────────────────── header ───────────────────────────── */

function layerKindLabel(t: T, kind: StageElement['kind']): string {
  return t(kind === 'text' ? 'inspector.kindText' : kind === 'image' ? 'inspector.kindImage'
    : kind === 'shape' ? 'inspector.kindShape' : 'inspector.kindBox');
}

/** What a clip is, by its file (as the media panel names them): the timeline's voice / music / sfx are all a sound. */
type ClipWhat = 'page' | 'video' | 'image' | 'audio' | 'caption';

function clipWhat(block: TimelineBlock): ClipWhat {
  if (block.kind === 'caption') return 'caption';
  if (block.src) {
    const kind = filmClipKind(block.src);
    return kind === 'mg' ? 'page' : kind === 'audio' ? 'audio' : filmSrcIsStill(block.src) ? 'image' : 'video';
  }
  return block.kind === 'mg' ? 'page' : block.kind === 'video' ? 'video' : 'audio';
}

/**
 * Align: left / center / right, top / middle / bottom — to the stage for one thing, to each other for several (with
 * the two ways of spacing them evenly). Grayed when the thing cannot be measured (not on screen now).
 */
function AlignBar({ t, onAlign, onDistribute }: { t: T; onAlign?: (edge: AlignEdge) => void; onDistribute?: (axis: 'x' | 'y') => void }) {
  const items: { edge: AlignEdge; label: string; icon: React.ReactNode }[] = [
    { edge: 'left', label: t('inspector.alignLeft'), icon: <AlignStartVertical size={ICON} /> },
    { edge: 'hcenter', label: t('inspector.alignHCenter'), icon: <AlignCenterVertical size={ICON} /> },
    { edge: 'right', label: t('inspector.alignRight'), icon: <AlignEndVertical size={ICON} /> },
    { edge: 'top', label: t('inspector.alignTop'), icon: <AlignStartHorizontal size={ICON} /> },
    { edge: 'vcenter', label: t('inspector.alignVCenter'), icon: <AlignCenterHorizontal size={ICON} /> },
    { edge: 'bottom', label: t('inspector.alignBottom'), icon: <AlignEndHorizontal size={ICON} /> },
  ];
  const btn = (key: string, label: string, icon: React.ReactNode, onClick?: () => void) => (
    <Tooltip key={key} label={label}>
      <button
        type="button"
        aria-label={label}
        disabled={!onClick}
        onClick={onClick}
        className="flex h-6 flex-1 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition hover:bg-[var(--bg-panel)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40"
      >
        {icon}
      </button>
    </Tooltip>
  );
  return (
    <div className="flex items-center gap-1.5">
      {[items.slice(0, 3), items.slice(3)].map((group, i) => (
        <div key={i} className="flex h-[26px] flex-1 items-center rounded-[6px] bg-[var(--bg-field)] p-px">
          {group.map((item) => btn(item.edge, item.label, item.icon, onAlign ? () => onAlign(item.edge) : undefined))}
        </div>
      ))}
      {onDistribute ? (
        <div className="flex h-[26px] w-[54px] shrink-0 items-center rounded-[6px] bg-[var(--bg-field)] p-px">
          {btn('dx', t('inspector.distributeH'), <AlignHorizontalDistributeCenter size={ICON} />, () => onDistribute('x'))}
          {btn('dy', t('inspector.distributeV'), <AlignVerticalDistributeCenter size={ICON} />, () => onDistribute('y'))}
        </div>
      ) : null}
    </div>
  );
}

/** The proportion lock beside W / H. */
function LockToggle({ t, locked, onChange }: { t: T; locked: boolean; onChange?: (next: boolean) => void }) {
  const label = locked ? t('inspector.aspectLocked') : t('inspector.aspectFree');
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-pressed={locked}
        aria-label={label}
        disabled={!onChange}
        onClick={() => onChange?.(!locked)}
        className={`flex h-[26px] w-6 items-center justify-center rounded-[6px] transition disabled:pointer-events-none ${
          locked
            ? 'bg-[var(--accent-soft)] text-[var(--text)]'
            : 'text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
        }`}
      >
        {locked ? <Link2 size={13} /> : <Unlink2 size={13} />}
      </button>
    </Tooltip>
  );
}

/** A refused change: why. */
function RefusalBanner({
  message, onDismiss, t,
}: {
  message: string;
  onDismiss: () => void;
  t: T;
}) {
  return (
    <div role="alert" className="mx-3 mb-2.5 rounded-[8px] border border-[color-mix(in_srgb,var(--err)_28%,transparent)] bg-[color-mix(in_srgb,var(--err)_7%,transparent)] px-2.5 py-2">
      <div className="flex items-start gap-2">
        <CircleAlert size={13} className="mt-[1px] shrink-0 text-[var(--err)]" />
        <p className="min-w-0 flex-1 text-[11px] leading-[16px] text-[var(--text)]">{message}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('inspector.dismiss')}
          className="-mr-1 -mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] hover:text-[var(--text)]"
        >
          <X size={12} />
        </button>
      </div>
    </div>
  );
}

/* ───────────────────────────── a layer's CSS ───────────────────────────── */

/** A layer's CSS property: its override's, else what the page draws it with now. */
function layerRead(element: StageElement): LookRead {
  return (prop) => {
    const key = camelOf(prop);
    const v = element.override?.style?.[key] ?? element.style?.[key];
    return v == null || v === '' ? undefined : String(v);
  };
}

/**
 * Properties for a layer's override. "None of mine" takes the person's change away, back to the page's own; when the
 * person had none and the page's own is not neutral (its CSS fades it), the neutral value is written over it.
 */
function layerStyle(element: StageElement, set: LookSet): Record<string, string | null> {
  const read = layerRead(element);
  const out: Record<string, string | null> = {};
  for (const [prop, v] of Object.entries(set)) {
    const key = camelOf(prop);
    if (v != null) { out[key] = v; continue; }
    const mine = element.override?.style?.[key] != null;
    out[key] = !mine && !isNeutral(prop, read(prop)) && NEUTRAL[prop] ? NEUTRAL[prop]! : null;
  }
  return out;
}

/* ───────────────────────── override edit fields ───────────────────────── */

/**
 * The `src` override: a typed path (project-relative or an https URL) plus, when the media pool is at hand, the same
 * picture picker the page's own picture uses. Clearing sends `null`, so the ordinary undo takes it back.
 */
function ImageSourceSection({ src, fallbackSrc, pictures, onCommit, t }: {
  src?: string;
  fallbackSrc?: string;
  pictures?: StagePictureActions;
  onCommit: (src: string | null) => void;
  t: T;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const drop = React.useRef(false);
  return (
    <Section
      id="source"
      title={t('inspector.srcSection')}
      aside={src ? (
        <SectionAction label={t('inspector.srcReset')} onClick={() => onCommit(null)}><RotateCcw size={11} /></SectionAction>
      ) : null}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[11px] text-[var(--text-muted)]">{t('inspector.srcPath')}</span>
        <input
          type="text"
          spellCheck={false}
          maxLength={512}
          value={draft ?? src ?? ''}
          placeholder={t('inspector.srcPlaceholder')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const next = draft?.trim() ?? '';
            if (!drop.current && draft != null && next !== (src ?? '')) onCommit(next || null);
            drop.current = false;
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === 'Escape') { e.preventDefault(); drop.current = true; e.currentTarget.blur(); }
          }}
          className="h-[26px] w-full rounded-[6px] bg-[var(--bg-field)] px-2 font-mono text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent placeholder:text-[var(--text-faint)] hover:ring-[var(--border)] focus:bg-[var(--bg-panel)] focus:ring-[1.5px] focus:ring-[var(--accent)]"
        />
      </label>
      {pictures ? (
        <PictureInput
          src={src ?? fallbackSrc ?? ''}
          host={{ pictures: pictures.pictures, ...(pictures.pickFromComputer ? { pickPicture: pictures.pickFromComputer } : {}) }}
          label={t('inspector.srcSection')}
          onPick={(path) => onCommit(path)}
          t={t}
        />
      ) : null}
      <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t('inspector.srcHint')}</p>
    </Section>
  );
}

/** A layer's `anim` keys: the old per-layer editor, kept as a debug entry (its section and tests stay); the parameter
 *  rows' diamonds are the way this is edited now. */
const SHOW_ANIM_KEYS = false;

/** `anim` keys, one channel at a time: add / delete a `[seconds, value]` pair, keep the rest exactly as it was. */
function AnimKeysSection({ anim, onCommit, t }: {
  anim?: OverrideAnim;
  onCommit: (anim: OverrideAnim | null) => void;
  t: T;
}) {
  const present = OVERRIDE_ANIM_CHANNELS.filter((c) => anim?.[c]?.keys?.length);
  const [channel, setChannel] = React.useState<OverrideAnimChannel>(present[0] ?? 'opacity');
  const [easing, setEasing] = React.useState<OverrideAnimEasing>(anim?.[channel]?.easing ?? 'linear');
  const [time, setTime] = React.useState('');
  const [values, setValues] = React.useState<string[]>(['']);
  /** film-doc needs two keys before a channel is valid; the first one waits here and is not written yet. */
  const [pending, setPending] = React.useState<OverrideAnimKey[] | null>(null);
  const data: OverrideAnimChannelData | undefined = anim?.[channel];
  const keys = pending ?? data?.keys ?? [];
  const triple = channel === 'translate' || channel === 'scale';
  const count = triple ? 3 : 1;
  React.useEffect(() => { setEasing(data?.easing ?? 'linear'); }, [channel, data?.easing]);
  React.useEffect(() => { setValues(Array.from({ length: triple ? 3 : 1 }, () => '')); }, [triple]);

  const channelLabels: Record<OverrideAnimChannel, string> = {
    opacity: t('inspector.animOpacity'),
    translate: t('inspector.animTranslate'),
    scale: t('inspector.animScale'),
    rotate: t('inspector.animRotate'),
  };
  const easingLabels: Record<OverrideAnimEasing, string> = {
    linear: t('inspector.animEaseLinear'),
    easeIn: t('inspector.animEaseIn'),
    easeOut: t('inspector.animEaseOut'),
    easeInOut: t('inspector.animEaseInOut'),
  };
  const showValue = (v: number | number[]) => Array.isArray(v) ? v.join(', ') : String(v);
  const put = (nextKeys: OverrideAnimKey[], nextEasing: OverrideAnimEasing = easing) => {
    const next: OverrideAnim = { ...(anim ?? {}) };
    if (nextKeys.length >= 2) next[channel] = { keys: nextKeys, easing: nextEasing };
    else delete next[channel];
    onCommit(Object.keys(next).length ? next : null);
  };
  const setKeys = (nextKeys: OverrideAnimKey[]) => {
    if (nextKeys.length >= 2) { put(nextKeys); setPending(null); }
    else { if (data?.keys.length) put([]); setPending(nextKeys.length ? nextKeys : null); }
  };
  const addKey = () => {
    const at = Number(time);
    const nums = values.slice(0, count).map(Number);
    if (!Number.isFinite(at) || at < 0 || nums.length !== count || nums.some((n) => !Number.isFinite(n))) return;
    const value: number | number[] = count === 1
      ? channel === 'opacity' ? Math.min(1, Math.max(0, nums[0]!)) : nums[0]!
      : nums;
    const nextKeys = [...keys, [at, value] as OverrideAnimKey].sort((a, b) => a[0] - b[0]);
    if (nextKeys.length > 64) return;
    setKeys(nextKeys);
    setTime('');
    setValues(Array.from({ length: count }, () => ''));
  };

  return (
    <Section id="advanced-properties" title={t('inspector.animSection')}>
      {present.length ? (
        <div className="flex flex-col gap-0.5 rounded-[6px] bg-[var(--bg-panel)] px-2 py-1.5">
          {present.map((c) => {
            const d = anim![c]!;
            return (
              <div key={c} className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="truncate">{channelLabels[c]}</span>
                <span className="tabular-nums">{t('inspector.animKeysCount').replace('{n}', String(d.keys.length))}{d.easing ? ` · ${easingLabels[d.easing]}` : ''}</span>
              </div>
            );
          })}
        </div>
      ) : null}
      <Row>
        <MenuSelect
          label={t('inspector.animChannel')}
          value={channel}
          groups={[{ choices: OVERRIDE_ANIM_CHANNELS.map((c) => ({ value: c, label: channelLabels[c] })) }]}
          onPick={(v) => { setChannel(v as OverrideAnimChannel); setPending(null); }}
        />
        <MenuSelect
          label={t('inspector.animEasing')}
          value={easing}
          groups={[{ choices: (Object.keys(easingLabels) as OverrideAnimEasing[]).map((e) => ({ value: e, label: easingLabels[e] })) }]}
          onPick={(v) => {
            const next = v as OverrideAnimEasing;
            setEasing(next);
            if (data && data.keys.length >= 2) put(data.keys, next);
          }}
        />
      </Row>
      {keys.length ? (
        <div className="flex flex-col gap-0.5">
          {keys.map(([at, value], i) => (
            <div key={`${at}-${i}`} className="flex items-center gap-1.5 text-[11px] text-[var(--text)]">
              <span className="w-12 shrink-0 tabular-nums text-[var(--text-muted)]">{at}s</span>
              <span className="min-w-0 flex-1 truncate tabular-nums">{showValue(value)}</span>
              <button
                type="button"
                aria-label={t('inspector.animKeyDelete')}
                title={t('inspector.animKeyDelete')}
                onClick={() => setKeys(keys.filter((_, j) => j !== i))}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t('inspector.animNone')}</p>
      )}
      {pending?.length === 1 ? (
        <p className="text-[11px] leading-[15px] text-[var(--text-muted)]">{t('inspector.animMinKeys')}</p>
      ) : null}
      <Row cols={3}>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-[var(--text-muted)]">{t('inspector.animTime')}</span>
          <input
            type="number"
            step="0.1"
            min={0}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="h-[26px] w-full rounded-[6px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent hover:ring-[var(--border)] focus:ring-[1.5px] focus:ring-[var(--accent)]"
          />
        </label>
        {Array.from({ length: count }, (_, i) => (
          <label key={i} className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--text-muted)]">
              {triple ? [t('inspector.x'), t('inspector.y'), t('inspector.animAxisZ')][i] : t('inspector.animValue')}
            </span>
            <input
              type="number"
              step="0.01"
              value={values[i] ?? ''}
              onChange={(e) => setValues((prev) => prev.map((v, j) => j === i ? e.target.value : v))}
              className="h-[26px] w-full rounded-[6px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent hover:ring-[var(--border)] focus:ring-[1.5px] focus:ring-[var(--accent)]"
            />
          </label>
        ))}
      </Row>
      <button
        type="button"
        onClick={addKey}
        className="h-6 self-start rounded-[6px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
      >
        {t('inspector.animAdd')}
      </button>
      <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t('inspector.animHint')}</p>
    </Section>
  );
}

/**
 * A layer's metadata: its `data-*` / `aria-*` attributes plus `class`, `alt`, `title`, `role`. The page's own values
 * and the override's are shown as one list; the remove button writes `null` so the page drops that attribute.
 * Each edit writes only the one key it touched, so the rest of the override is left exactly as it was.
 */
function ElementAttributesSection({ attrs, overrideAttrs, onCommit, t }: {
  attrs?: Record<string, string>;
  overrideAttrs?: Record<string, string | null>;
  onCommit: (patch: Record<string, string | null>) => void;
  t: T;
}) {
  const rows = mergedAttrRows(attrs, overrideAttrs);
  const [draft, setDraft] = React.useState<Record<string, string> | null>(null);
  const droppedKey = React.useRef<string | null>(null);
  const [newKey, setNewKey] = React.useState('');
  const [newValue, setNewValue] = React.useState('');
  const [problem, setProblem] = React.useState<string | null>(null);

  const commitValue = (key: string, raw: string) => {
    const dropped = droppedKey.current === key;
    droppedKey.current = null;
    setDraft(null);
    if (dropped) return;
    const next = raw.trim();
    if (!isEditableAttrValue(next)) { setProblem(t('inspector.attrBadValue')); return; }
    const patch = attrPatch(rows, key, next);
    setProblem(null);
    if (patch) onCommit(patch);
  };
  const add = () => {
    const key = newKey.trim();
    const value = newValue.trim();
    if (!isEditableAttrKey(key)) { setProblem(t('inspector.attrBadKey')); return; }
    if (!isEditableAttrValue(value)) { setProblem(t('inspector.attrBadValue')); return; }
    if (!(key in (overrideAttrs ?? {})) && Object.keys(overrideAttrs ?? {}).length >= ATTR_MAX_COUNT) {
      setProblem(t('inspector.attrTooMany'));
      return;
    }
    setProblem(null);
    onCommit({ [key]: value });
    setNewKey('');
    setNewValue('');
  };

  return (
    <Section id="element-attributes" title={t('inspector.attrSection')}>
      {rows.length ? (
        <div className="flex flex-col gap-1">
          {rows.map((row) => (
            <div key={row.key} className="flex items-center gap-1.5">
              <span className="w-[38%] shrink-0 truncate font-mono text-[10px] text-[var(--text-muted)]" title={row.key}>{row.key}</span>
              <input
                type="text"
                spellCheck={false}
                maxLength={ATTR_MAX_VALUE}
                value={draft?.[row.key] ?? row.value ?? ''}
                placeholder={row.removed ? t('inspector.attrRemoved') : undefined}
                aria-label={row.key}
                onChange={(e) => setDraft((d) => ({ ...(d ?? {}), [row.key]: e.target.value }))}
                onBlur={(e) => commitValue(row.key, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                  if (e.key === 'Escape') { e.preventDefault(); droppedKey.current = row.key; e.currentTarget.blur(); }
                }}
                className="h-[26px] min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-2 font-mono text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent placeholder:text-[var(--text-faint)] hover:ring-[var(--border)] focus:bg-[var(--bg-panel)] focus:ring-[1.5px] focus:ring-[var(--accent)]"
              />
              <button
                type="button"
                aria-label={t('inspector.attrDelete')}
                title={t('inspector.attrDelete')}
                onClick={() => {
                  setProblem(null);
                  const patch = attrPatch(rows, row.key, null);
                  if (patch) onCommit(patch);
                }}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t('inspector.attrNone')}</p>
      )}
      <Row cols={3}>
        <input
          type="text"
          spellCheck={false}
          maxLength={128}
          value={newKey}
          placeholder={t('inspector.attrKey')}
          aria-label={t('inspector.attrKey')}
          onChange={(e) => setNewKey(e.target.value)}
          className="h-[26px] w-full rounded-[6px] bg-[var(--bg-field)] px-2 font-mono text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent placeholder:text-[var(--text-faint)] hover:ring-[var(--border)] focus:ring-[1.5px] focus:ring-[var(--accent)]"
        />
        <input
          type="text"
          spellCheck={false}
          maxLength={ATTR_MAX_VALUE}
          value={newValue}
          placeholder={t('inspector.attrValue')}
          aria-label={t('inspector.attrValue')}
          onChange={(e) => setNewValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          className="h-[26px] w-full rounded-[6px] bg-[var(--bg-field)] px-2 font-mono text-[11px] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent placeholder:text-[var(--text-faint)] hover:ring-[var(--border)] focus:ring-[1.5px] focus:ring-[var(--accent)]"
        />
        <button
          type="button"
          onClick={add}
          className="flex h-[26px] items-center justify-center gap-1 rounded-[6px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
        >
          <Plus size={11} />{t('inspector.attrAdd')}
        </button>
      </Row>
      {problem ? (
        <p className="flex items-center gap-1 text-[11px] leading-[15px] text-[var(--text-muted)]">
          <CircleAlert size={11} className="shrink-0" />{problem}
        </p>
      ) : (
        <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">{t('inspector.attrHint')}</p>
      )}
    </Section>
  );
}

/* ───────────────────────────── a layer on the picture ───────────────────────────── */

/**
 * Which copies a style change goes to when a list renders several. Words are not scoped: copies showing the same
 * words come from one template, so changing them changes all (see TextSection).
 */
type Scope = 'one' | 'all' | 'similar';

function LayerPanel({
  element, geometry, inlineTextFailure, onEditStyle, onEditSimilar, countSimilar, onPreviewStyle, onEditText, onPreviewText,
  onEditOverride, onPreviewOverride, onEditMask, pictures, layerProps,
}: {
  element: StageElement;
  geometry?: StageGeometry | null;
  inlineTextFailure?: InlineTextFailure | null;
  onEditStyle: (loc: string, patch: StageElementStyle) => Promise<string | null>;
  /** A style for every layer like this one (its tag and classes) in the film's pages: "All like it". */
  onEditSimilar?: (element: StageElement, patch: StageElementStyle) => Promise<string | null>;
  /** How many page clips "All like it" reaches. */
  countSimilar?: (element: StageElement) => Promise<number>;
  onPreviewStyle: (loc: string, patch: StageElementStyle) => void;
  onEditText: (edit: StageTextEdit) => Promise<StageEditFailure | null>;
  onPreviewText?: (loc: string, value: string) => void;
  onEditOverride?: (
    element: StageElement,
    patch: OverrideGeometry | null,
    allCopies: boolean,
    pivot?: OverridePivot,
  ) => Promise<string | null>;
  onPreviewOverride?: (loc: string, g: NodeOverride, pivot?: OverridePivot) => void;
  onSelectParent?: (loc: string, clipLoc?: string) => void;
  onSelectClip?: (clipLoc: string) => void;
  onEditMask?: (session: MaskSession | null) => void;
  pictures?: StagePictureActions;
  layerProps?: LayerPropsActions;
}) {
  const t = useT();
  const [refusal, setRefusalState] = React.useState<string | null>(null);
  /* after a refusal the fields below remount: a field still holding the value just typed would look as if it took */
  const [rev, setRev] = React.useState(0);
  const setRefusal = (next: string | null) => {
    setRefusalState(next);
    if (next) setRev((n) => n + 1);
  };
  const copies = element.instances != null && element.instances > 1 ? element.instances : 0;
  const [scope, setScope] = React.useState<Scope>('one');
  /* "All like it": text with a class to go by; how many page clips it reaches, once counted */
  const likeIt = element.kind === 'text' && Boolean(element.similar) && Boolean(onEditSimilar);
  const [likeCount, setLikeCount] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!likeIt || !countSimilar) return undefined;
    let live = true;
    void countSimilar(element).then((n) => { if (live) setLikeCount(n); });
    return () => { live = false; };
  }, [likeIt, countSimilar, element.similar, element.clipLoc]); // eslint-disable-line react-hooks/exhaustive-deps
  const loc = element.loc;
  const bare = sourceLocBare(loc) ?? loc;

  /* a text edit made in place on the picture was refused: the reason shows here */
  const failureSeq = inlineTextFailure?.seq;
  React.useEffect(() => {
    const f = inlineTextFailure;
    const text = element.text;
    if (!f || !text || f.loc !== text.loc) return;
    setRefusal(f.failure.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failureSeq]);

  /* the anchor below is a hook: it has to run before the early return */
  const geoAnchor = React.useRef<StageGeometry | null>(null);
  React.useEffect(() => { geoAnchor.current = null; }, [element.loc, element.override]);
  /* aspect lock: on by default for text (squashed letters are never wanted), off otherwise */
  const [ratioLocked, setRatioLocked] = React.useState(element.kind === 'text');
  /* the properties a preview has painted: what a revert paints back */
  const previewedKeys = React.useRef(new Set<string>());

  if (!loc || !bare) return null;
  const styleLoc = copies && scope === 'all' ? bare : loc;
  const style = element.style ?? {};
  const kind = element.kind;

  /** A style patch for the stage: "none of mine" is unset (the stage takes the property away). */
  const stagePatch = (set: Record<string, string | null>): StageElementStyle => {
    const out: StageElementStyle = {};
    for (const [k, v] of Object.entries(set)) out[k] = v ?? undefined;
    return out;
  };
  const commitStyle = async (patch: StageElementStyle) => {
    previewedKeys.current.clear();
    onPreviewStyle(styleLoc, patch);
    setRefusal(null);
    const failed = scope === 'similar' && onEditSimilar ? await onEditSimilar(element, patch) : await onEditStyle(styleLoc, patch);
    if (!failed) return;
    /* refused: take the change back off the picture, or it keeps a look the film does not have */
    const back: StageElementStyle = {};
    for (const key of Object.keys(patch)) back[key] = style[key];
    onPreviewStyle(styleLoc, back);
    setRefusal(failed);
  };
  const look: Look = makeLook([element], layerRead, {
    commit: ([[, set]]) => { void commitStyle(stagePatch(layerStyle(element, set))); },
    preview: (sets) => {
      if (!sets.length) return;
      const patch = stagePatch(layerStyle(element, sets[0]![1]));
      for (const k of Object.keys(patch)) previewedKeys.current.add(k);
      onPreviewStyle(styleLoc, patch);
    },
    revert: () => {
      const back: StageElementStyle = {};
      for (const k of previewedKeys.current) back[k] = element.override?.style?.[k] ?? style[k];
      previewedKeys.current.clear();
      if (Object.keys(back).length) onPreviewStyle(styleLoc, back);
    },
  });

  /*
   * Position and size are an override. The panel shows X / Y, W / H on the stage and the angle as
   * the stage measures them (geometry); what is written is the override's offset / factors, converted back by
   * `unit` (the offset is in the parent's coordinates). Not measurable (not on screen) → the written offset.
   * With "All N copies" one override covers every copy, otherwise only the picked one.
   */
  const override = element.override ?? {};
  /* the stage's own type has not caught up with P1A's two fields yet; read them through the wider shape */
  const editableOverride = override as EditableOverride;
  const ot = override.t ?? [0, 0];
  const [osx, osy] = scalePair(override.s);
  const liveGeo = geometry && geometry.kind === 'layer' && geometry.loc === element.loc ? geometry : null;
  /*
   * While previewing, work from the geometry measured when the preview **began**: the preview moves the layer, the
   * measurement follows, and adding it to the written offset again would count the same move twice — a dragged
   * number jitters back and a typed one misses. Released on commit or revert.
   */
  const geo = geoAnchor.current ?? liveGeo;
  const canMove = Boolean(onEditOverride && element.clipLoc);
  const commitOverride = async (patch: OverrideGeometry | null, pivot?: OverridePivot) => {
    geoAnchor.current = null;
    if (!onEditOverride) return;
    setRefusal(null);
    const failed = await onEditOverride(element, patch, Boolean(copies) && scope === 'all', pivot);
    if (!failed) return;
    onPreviewOverride?.(styleLoc, override);
    setRefusal(failed);
  };
  const previewGeom = (part: NodeOverride, pivot?: OverridePivot) => {
    geoAnchor.current ??= liveGeo;
    onPreviewOverride?.(styleLoc, { ...override, ...part }, pivot);
  };
  const revertGeom = () => {
    geoAnchor.current = null;
    onPreviewOverride?.(styleLoc, override);
  };
  /** The override offset that puts the layer at stage (x, y). */
  const offsetFor = (x: number | null, y: number | null): [number, number] => {
    if (!geo) return [x ?? ot[0], y ?? ot[1]];
    /* moved (dx, dy) on the stage; the offset is in the parent's coordinates, so turn it back by the parent's angle */
    const dx = (x == null ? 0 : x - geo.x) * geo.unit;
    const dy = (y == null ? 0 : y - geo.y) * geo.unit;
    const pr = ((geo.parentR ?? 0) * Math.PI) / 180;
    return [
      round1(ot[0] + dx * Math.cos(pr) + dy * Math.sin(pr)),
      round1(ot[1] - dx * Math.sin(pr) + dy * Math.cos(pr)),
    ];
  };
  /**
   * W / H write the override's x / y factors (both together when the aspect is locked). The top left stays put;
   * the offset that keeps it there is added by the caller from what the stage measures.
   */
  const sizeFor = (w: number | null, h: number | null): { s: number | [number, number] } | null => {
    if (!geo || !(geo.w > 0) || !(geo.h > 0)) return null;
    const kx = w != null ? w / geo.w : ratioLocked && h != null ? h / geo.h : 1;
    const ky = h != null ? h / geo.h : ratioLocked && w != null ? w / geo.w : 1;
    if (!(kx > 0) || !(ky > 0)) return null;
    const clampS = (v: number) => Math.round(Math.min(50, Math.max(0.02, v)) * 10000) / 10000;
    return { s: compactScale(clampS(osx * kx), clampS(osy * ky)) };
  };
  const alignTo = (edge: AlignEdge) => {
    if (!geo) return;
    const { w: sw, h: sh } = geo.stage;
    const x = edge === 'left' ? 0 : edge === 'hcenter' ? (sw - geo.w) / 2 : edge === 'right' ? sw - geo.w : null;
    const y = edge === 'top' ? 0 : edge === 'vcenter' ? (sh - geo.h) / 2 : edge === 'bottom' ? sh - geo.h : null;
    const next = offsetFor(x, y);
    if (next[0] === ot[0] && next[1] === ot[1]) return;
    previewGeom({ t: next });
    void commitOverride({ t: next });
  };
  const moved = Boolean(override.t?.[0] || override.t?.[1] || osx !== 1 || osy !== 1 || override.r);
  /* style keys applied as an override */
  const overrideStyle = override.style ?? {};
  const overrideStyleKeys = Object.keys(overrideStyle);
  const stageW = geo?.stage.w ?? FILM_DEFAULT_STAGE.w;
  const stageH = geo?.stage.h ?? FILM_DEFAULT_STAGE.h;

  const declaredKeys = new Set(element.declaredStyle ?? []);
  const bgProp = declaredKeys.has('background') ? 'background' : 'background-color';
  /* text in an SVG (`<text>` / `<tspan>`): no line layout, its color is fill — those sections look different */
  const svgText = kind === 'text' && isSvgTextTag(element.tag ?? '');
  /* a line with its own fill (a badge, a tag): it has a background and corners, as a box */
  const textFilled = kind === 'text' && !svgText && style.backgroundColor != null;
  /* the override's own CSS, as declarations: what Advanced shows of it */
  const overrideCss = Object.entries(overrideStyle)
    .map(([k, v]) => `${kebabOf(k)}: ${typeof v === 'number' && !/opacity|z-index|font-weight|line-height|flex/.test(kebabOf(k)) ? `${v}px` : v}`)
    .join('; ');

  return (
    <InspectorWorkspace kind="layer">
      {copies || likeIt ? (
        <InspectorEditable><div className="px-3 pb-2.5">
          <Segmented
            label={t('inspector.scope')}
            value={scope}
            onChange={(v) => setScope(v as Scope)}
            options={[
              copies
                ? { value: 'one', label: t('inspector.scopeOne').replace('{i}', String(element.instance ?? 1)) }
                : { value: 'one', label: t('inspector.scopeThis') },
              ...(copies ? [{ value: 'all', label: t('inspector.scopeAll').replace('{n}', String(copies)) }] : []),
              /* the look of every title like it, in every page that has one (lib/similar-layers); words and places stay each one's */
              ...(likeIt ? [{
                value: 'similar', title: t('inspector.scopeSimilarHint'),
                label: likeCount && likeCount > 1 ? t('inspector.scopeSimilarIn').replace('{n}', String(likeCount)) : t('inspector.scopeSimilar'),
              }] : []),
            ]}
          />
        </div></InspectorEditable>
      ) : null}
      {refusal ? (
        <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} />
      ) : null}

      <React.Fragment key={rev}>
      {element.text ? (
        <TextSection
          text={element.text}
          {...(layerProps ? { aside: <PropButton element={element} type="text" actions={layerProps} t={t} /> } : {})}
          shared={copies}
          onEditText={onEditText}
          onPreviewText={onPreviewText}
          onRefused={setRefusal}
        />
      ) : null}

      {/* a picture: another file in its place, from the project or this computer, or dropped from the media pane */}
      {element.picture && pictures ? (
        <Section
          id="picture"
          title={t('inspector.picture')}
          aside={(
            <span className="flex items-center">
              {element.picture.changed ? (
                <SectionAction label={t('stageMenu.pictureOwn')} onClick={() => pictures.put(element, null)}>
                  <RotateCcw size={11} />
                </SectionAction>
              ) : null}
              {layerProps ? <PropButton element={element} type="image" actions={layerProps} t={t} /> : null}
            </span>
          )}
        >
          <PictureInput
            src={element.picture.src}
            host={{ pictures: pictures.pictures, ...(pictures.pickFromComputer ? { pickPicture: pictures.pickFromComputer } : {}) }}
            label={t('inspector.picture')}
            onPick={(path) => pictures.put(element, path)}
            t={t}
          />
        </Section>
      ) : null}

      {canMove ? (
        <Section
          id="position"
          title={t('inspector.position')}
          aside={moved ? (
            <SectionAction
              label={t('inspector.resetPosition')}
              onClick={() => {
                onPreviewOverride?.(styleLoc, overrideStyleKeys.length ? { style: override.style } : {});
                /* reset the geometry only: style overrides stay (Advanced has its own Clear) */
                void commitOverride(overrideStyleKeys.length ? { t: [0, 0], s: 1, r: 0 } : null);
              }}
            >
              <RotateCcw size={11} />
            </SectionAction>
          ) : null}
        >
          <AlignBar t={t} onAlign={geo ? alignTo : undefined} />
          <Row>
            <NumField
              label={geo ? t('inspector.x') : t('inspector.offsetX')}
              prefix="X"
              value={geo ? geo.x : ot[0]}
              min={-COORD_LIMIT}
              max={COORD_LIMIT}
              ctx={{ percent: stageW }}
              onPreview={(x) => previewGeom({ t: offsetFor(x, null) })}
              onRevert={revertGeom}
              onCommit={(x) => { void commitOverride({ t: offsetFor(x, null) }); }}
              /* Alt + 点一下：把 X 的偏移拿掉，Y 留着（0 是舞台左边，不是“默认”） */
              onReset={() => { previewGeom({ t: [0, ot[1]] }); void commitOverride({ t: [0, ot[1]] }); }}
            />
            <NumField
              label={geo ? t('inspector.y') : t('inspector.offsetY')}
              prefix="Y"
              value={geo ? geo.y : ot[1]}
              min={-COORD_LIMIT}
              max={COORD_LIMIT}
              ctx={{ percent: stageH }}
              onPreview={(y) => previewGeom({ t: offsetFor(null, y) })}
              onRevert={revertGeom}
              onCommit={(y) => { void commitOverride({ t: offsetFor(null, y) }); }}
              onReset={() => { previewGeom({ t: [ot[0], 0] }); void commitOverride({ t: [ot[0], 0] }); }}
            />
          </Row>
          {geo ? (
            <div className="grid grid-cols-[1fr_1fr_24px] items-center gap-1.5">
              <NumField
                label={t('inspector.width')}
                prefix="W"
                value={geo.w}
                min={1}
                max={COORD_LIMIT}
                ctx={{ percent: stageW }}
                onPreview={(w) => { const g = sizeFor(w, null); if (g) previewGeom(g, PIVOT_TOP_LEFT); }}
                onRevert={revertGeom}
                onCommit={(w) => { const g = sizeFor(w, null); if (g) void commitOverride(g, PIVOT_TOP_LEFT); }}
              />
              <NumField
                label={t('inspector.height')}
                prefix="H"
                value={geo.h}
                min={1}
                max={COORD_LIMIT}
                ctx={{ percent: stageH }}
                onPreview={(h) => { const g = sizeFor(null, h); if (g) previewGeom(g, PIVOT_TOP_LEFT); }}
                onRevert={revertGeom}
                onCommit={(h) => { const g = sizeFor(null, h); if (g) void commitOverride(g, PIVOT_TOP_LEFT); }}
              />
              <LockToggle t={t} locked={ratioLocked} onChange={setRatioLocked} />
            </div>
          ) : null}
          <Row>
            <NumField
              label={t('inspector.rotate')}
              prefix={<RotateGlyph />}
              value={geo ? geo.r : override.r ?? 0}
              unit="°"
              def={0}
              onPreview={(r) => previewGeom({ r: wrapDeg(r) }, PIVOT_CENTER)}
              onRevert={revertGeom}
              onCommit={(r) => { void commitOverride({ r: wrapDeg(r) }, PIVOT_CENTER); }}
            />
            {geo ? <span /> : (
              <NumField
                label={t('inspector.scale')}
                prefix={<Maximize2 size={10} />}
                value={Math.round(osx * 1000) / 10}
                unit="%"
                min={2}
                max={5000}
                def={100}
                onPreview={(n) => previewGeom({ s: n / 100 }, PIVOT_CENTER)}
                onRevert={revertGeom}
                onCommit={(n) => { void commitOverride({ s: round3(n / 100) }, PIVOT_CENTER); }}
              />
            )}
          </Row>
        </Section>
      ) : null}

      {kind === 'text' ? <TypographySection look={look} t={t} svg={svgText} sample={element.text?.value ?? ''} /> : null}

      {kind === 'image' || kind === 'box' ? (
        <CropSection
          look={look}
          t={t}
          fit={kind === 'image'}
          framing={kind === 'image'}
          box={geo ? { w: geo.w, h: geo.h } : null}
        />
      ) : null}

      <MaskSection
        look={look}
        t={t}
        box={geo ? { w: geo.w, h: geo.h } : null}
        target={{ kind: 'layer', loc, ...(element.clipLoc ? { clipLoc: element.clipLoc } : {}) }}
        {...(onEditMask ? { onEditMask } : {})}
      />

      {/* in this order: appearance, fill, stroke, effects; then the picture's color adjustments */}
      <AppearanceSection
        look={look}
        t={t}
        radius={kind === 'box' || kind === 'image' || textFilled}
        {...(layerProps ? { aside: <PropButton element={element} type="boolean" actions={layerProps} t={t} /> } : {})}
      />
      <FillSection
        look={look}
        t={t}
        fills={[
          ...(kind === 'text' ? [{ prop: svgText ? 'fill' : 'color', label: svgText ? t('inspector.fill') : t('inspector.color') }] : []),
          ...(textFilled ? [{ prop: bgProp, label: t('inspector.background'), removable: true }] : []),
          ...(kind === 'box' && style.backgroundColor != null ? [{ prop: bgProp, label: t('inspector.fill'), removable: true }] : []),
          /* a shape's fill, as its CSS or its own fill="" attribute paints it */
          ...(kind === 'shape' && (style.fill != null || declaredKeys.has('fill')) ? [{ prop: 'fill', label: t('inspector.fill') }] : []),
        ]}
        add={kind === 'box' && style.backgroundColor == null ? { prop: bgProp, label: t('inspector.fill'), value: '#ffffff' } : null}
      />
      {kind === 'shape' || svgText ? null : <StrokeSection look={look} t={t} />}
      <EffectsSection look={look} t={t} inner={kind === 'box' || textFilled} />
      <AdjustSection look={look} t={t} />
      {onEditOverride ? (
        <React.Fragment>
          {/* no `editable` whitelist reaches the panel yet: both new fields live in the inspector's Advanced category */}
          <ImageSourceSection
            src={editableOverride.src}
            fallbackSrc={element.picture?.src}
            {...(pictures ? { pictures } : {})}
            onCommit={(path) => { void commitOverride({ src: path }); }}
            t={t}
          />
          {SHOW_ANIM_KEYS ? (
            <AnimKeysSection
              anim={editableOverride.anim}
              onCommit={(next) => { void commitOverride({ anim: next }); }}
              t={t}
            />
          ) : null}
          <ElementAttributesSection
            attrs={element.attrs}
            overrideAttrs={editableOverride.attrs}
            onCommit={(patch) => { void commitOverride({ attrs: patch }); }}
            t={t}
          />
          <AdvancedSection
            t={t}
            css={rawDeclarations(overrideCss)}
            onCommit={(set) => {
              const patch: Record<string, string | null> = {};
              for (const [k, v] of Object.entries(set)) patch[camelOf(k)] = v;
              void commitOverride({ style: patch });
            }}
            {...(overrideStyleKeys.length ? {
              onClear: () => {
                const cleared: Record<string, null> = {};
                for (const key of overrideStyleKeys) cleared[key] = null;
                void commitOverride({ style: cleared });
              },
            } : {})}
          />
        </React.Fragment>
      ) : null}
      </React.Fragment>
    </InspectorWorkspace>
  );
}

/**
 * The words themselves, saved on blur — painted as they are typed, written once.
 */
/** Making a layer a property of its clip, and no longer: the inspector's ◇ (lib/component-props). */
export interface LayerPropsActions {
  /** The properties of the layer's clip now. */
  list: (element: StageElement) => ComponentProp[];
  /** Write them. */
  save: (element: StageElement, next: readonly ComponentProp[]) => void;
}

/**
 * ◇ beside the layer's words, its picture or its showing: makes it a property of the clip (named from what it is, renamed
 * in the clip's Properties), or, filled when it is one, takes the property away.
 */
function PropButton({ element, type, actions, t }: {
  element: StageElement; type: 'text' | 'image' | 'boolean'; actions: LayerPropsActions; t: T;
}) {
  const list = actions.list(element);
  const picture = element.picture;
  /* a frame holding one picture: the property is its <img>'s */
  const own = layerTarget(element);
  const target = type === 'image' && picture?.at ? { at: picture.at, ...(picture.n ? { n: picture.n } : {}) } : own;
  if (!target || (type === 'image' && !picture)) return null;
  const bound = propOf(list, type, target);
  const words = element.text?.value.replace(/\s+/g, ' ').trim() ?? '';
  const file = picture ? decodeURIComponent(picture.src.split(/[?#]/)[0]!.split('/').pop() ?? '').replace(/\.[^.]+$/, '') : '';
  const name = type === 'text' ? (words.length > 24 ? `${words.slice(0, 24)}…` : words) || t('inspector.propText')
    : type === 'image' ? file || t('inspector.picture')
      /* a layer named by its tag alone (div) is named by its picture, else its kind */
      : t('inspector.propShowName').replace('{name}', element.label && element.label !== element.tag ? element.label
        : file || (element.kind === 'clip' ? element.label : layerKindLabel(t, element.kind)));
  const label = bound
    ? t('inspector.propBound').replace('{name}', bound.name)
    : t(type === 'text' ? 'inspector.propMakeText' : type === 'image' ? 'inspector.propMakePicture' : 'inspector.propMakeShow');
  const make = (): ComponentProp => (type === 'image'
    ? { name, type, kind: picture!.kind, ...target }
    : { name, type, ...target });
  return (
    <SectionAction label={label} onClick={() => actions.save(element, bound ? withoutProp(list, bound.name) : withProp(list, make()))}>
      <Diamond size={11} className={bound ? 'fill-[var(--accent)] text-[var(--accent)]' : ''} />
    </SectionAction>
  );
}

function TextSection({
  text, shared, onEditText, onPreviewText, onRefused, aside,
}: {
  text: NonNullable<StageElement['text']>;
  /** Beside the title: making the words a property of the clip. */
  aside?: React.ReactNode;
  /** How many copies share these words: changing them changes all, and the panel says so. */
  shared: number;
  onEditText: (edit: StageTextEdit) => Promise<StageEditFailure | null>;
  /** Paints the words as they are typed; on refusal paints the old words back (see send). */
  onPreviewText?: (loc: string, value: string) => void;
  onRefused: (message: string | null) => void;
}) {
  const t = useT();
  const [raw, setRaw] = React.useState(text.value);
  const [saving, setSaving] = React.useState(false);
  /* the picture paints the words as they are typed, and the layer is measured again from the picture: while typing,
     `text.value` is the typed words, not the written ones. What was written is kept from before the first key. */
  const written = React.useRef(text.value);
  const typing = React.useRef(false);
  React.useEffect(() => {
    if (typing.current) return;
    written.current = text.value;
    setRaw(text.value);
  }, [text.value]);
  React.useEffect(() => {
    typing.current = false;
    written.current = text.value;
    setRaw(text.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text.loc]);
  const send = async (value: string) => {
    onRefused(null);
    setSaving(true);
    const loc = text.loc;
    const failed = await onEditText({ loc, value, expect: written.current });
    setSaving(false);
    typing.current = false;
    if (!failed) { written.current = value; return; }
    /* not written: the box and the picture go back to the written words, or it looks as if it took */
    setRaw(written.current);
    onPreviewText?.(loc, written.current);
    onRefused(failed.error);
  };
  /* Esc is "never mind": it blurs right after, and that blur still reads the half-typed words */
  const cancelled = React.useRef(false);
  const save = () => {
    if (cancelled.current) { cancelled.current = false; return; }
    if (raw === written.current) { typing.current = false; return; }
    void send(raw);
  };
  return (
    <Section
      id="text"
      title={t('inspector.content')}
      aside={shared || aside ? (
        <span className="flex items-center gap-1.5">
          {shared ? (
            <span className="text-[11px] text-[var(--text-faint)]">
              {t('inspector.mapTextShared').replace('{n}', String(shared))}
            </span>
          ) : null}
          {aside}
        </span>
      ) : null}
    >
      <textarea
        value={raw}
        aria-label={t('inspector.content')}
        onChange={(e) => {
          cancelled.current = false;
          typing.current = true;
          setRaw(e.target.value);
          /* the picture follows the words as they are typed; the write still waits for blur / Enter */
          onPreviewText?.(text.loc, e.target.value);
        }}
        onBlur={save}
        onKeyDown={(e) => {
          /* Enter saves, as every editor does; Shift+Enter is a new line */
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
          }
          if (e.key === 'Escape') {
            cancelled.current = true;
            typing.current = false;
            setRaw(written.current);
            onPreviewText?.(text.loc, written.current);
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
        rows={Math.min(6, Math.max(2, raw.split('\n').length))}
        className={`w-full resize-none rounded-[6px] bg-[var(--bg-field)] px-2 py-1.5 text-[12px] leading-[1.5] text-[var(--text)] outline-none ring-1 ring-inset ring-transparent transition hover:ring-[var(--border)] focus:bg-[var(--bg-panel)] focus:ring-[1.5px] focus:ring-[var(--accent)] ${saving ? 'opacity-60' : ''}`}
      />
      <p className="text-[11px] leading-[15px] text-[var(--text-faint)]">
        {t('inspector.editOnCanvas')}
      </p>
    </Section>
  );
}

/**
 * Several layers selected on the picture: how many, of what, and where their box is. They are moved together on
 * the picture (dragged, nudged, aligned from the menu); here what they share: their look, and their type when all
 * are text.
 */
function GroupPanel({ geometry, group, layers, onEditLayers, onPlace, t }: {
  geometry: StageGeometry;
  group: NonNullable<StageGeometry['group']>;
  layers?: readonly StageElement[];
  onEditLayers?: (list: LayerEdit[]) => Promise<string | null>;
  /** Their bounds typed: moved (x, y) or scaled in proportion (w, h). */
  onPlace?: (to: { x?: number; y?: number; w?: number; h?: number }) => void;
  t: T;
}) {
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const cell = (label: string, value: number, key: 'x' | 'y' | 'w' | 'h') => (
    <NumField
      label={label}
      prefix={label.slice(0, 1)}
      value={Math.round(value * 10) / 10}
      {...(key === 'w' || key === 'h' ? { min: 1 } : {})}
      disabled={!onPlace}
      onCommit={(n) => onPlace?.({ [key]: n })}
    />
  );
  /* the layers selected: the app's list, else the picture's own (a marquee's, a Shift-click's) */
  const targets = (layers ?? group.elements ?? []).filter((l) => l.clipLoc);
  const look = targets.length && onEditLayers ? makeLook(targets, layerRead, {
    commit: (sets) => {
      setRefusal(null);
      void onEditLayers(sets.map(([element, set]) => ({ element, patch: { style: layerStyle(element, set) } })))
        .then((failed) => setRefusal(failed));
    },
  }) : null;
  const allText = targets.length > 0 && targets.every((l) => l.kind === 'text' && !isSvgTextTag(l.tag ?? ''));
  return (
    <InspectorWorkspace kind="multiple" label={t('inspector.multiLayers').replace('{n}', String(group.n))}>
      {refusal ? <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} /> : null}
      <Section id="position" title={t('inspector.position')}>
        <Row>{cell(t('inspector.x'), geometry.x, 'x')}{cell(t('inspector.y'), geometry.y, 'y')}</Row>
        <Row>{cell(t('inspector.width'), geometry.w, 'w')}{cell(t('inspector.height'), geometry.h, 'h')}</Row>
        <p className="text-[11px] leading-[16px] text-[var(--text-faint)]">{t('inspector.multiLayersHint')}</p>
      </Section>
      {look ? (
        <>
          {allText ? <TypographySection look={look} t={t} sample={targets[0]?.text?.value ?? ''} /> : null}
          <AppearanceSection look={look} t={t} radius={targets.every((l) => l.kind === 'box' || l.kind === 'image')} />
          {allText ? <FillSection look={look} t={t} fills={[{ prop: 'color', label: t('inspector.color') }]} /> : null}
          {targets.some((l) => l.kind === 'shape') ? null : <StrokeSection look={look} t={t} />}
          <EffectsSection look={look} t={t} inner={targets.every((l) => l.kind === 'box')} />
          <AdjustSection look={look} t={t} />
        </>
      ) : null}
    </InspectorWorkspace>
  );
}

/* ───────────────────────────── a clip on the timeline ───────────────────────────── */

/** Whether a clip has a volume: sounds always, a video when it carries its own sound (a page has none). */
function blockHasVolume(b: TimelineBlock): boolean {
  return b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music' || Boolean(b.ownAudio);
}

function blockHasAudioFx(b: TimelineBlock): boolean {
  return b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music' || b.kind === 'video' && Boolean(b.ownAudio);
}

/** The panel shows linear volume only: film.html writes `volume`, a code-shaped film `gainDb`; `1` is as is. */
function linearVolumeOf(b: TimelineBlock): number {
  return b.volume ?? filmGainDbToVolume(b.gainDb ?? 0);
}

/** One volume for a batch of clips: `volume` in film.html, `gainDb` otherwise (back to as-is removes the key). */
function volumeEdits(blocks: readonly TimelineBlock[], apply: FieldApply): ClipEdit[] {
  return blocks.flatMap((b) => {
    if (!b.loc || !blockHasVolume(b)) return [];
    const v = dbToVolume(apply(volumeToDb(linearVolumeOf(b))));
    if (v === round3(linearVolumeOf(b))) return [];
    if (parseFilmDocLoc(b.loc) != null) return [{ loc: b.loc, prop: 'volume', value: v }];
    return [{ loc: b.loc, prop: 'gainDb', value: filmVolumeToGainDb(v) ?? null }];
  });
}

/**
 * How long a clip can run on the film: until its source runs out (none for a still, or a page, which holds its last
 * frame past its end), and not into the next clip on its track, as a trim on the timeline stops there — unless the
 * timeline's magnet is on (`ripple`): then the next clip is pushed along.
 */
function longestSec(block: TimelineBlock, durSec: number, ripple: boolean): number | undefined {
  const bySource = block.room?.tailMs != null ? durSec + block.room.tailMs / 1000 : Infinity;
  const byNext = block.nextMs != null && !ripple ? (block.nextMs - block.startMs) / 1000 : Infinity;
  const sec = Math.min(bySource, byNext);
  /* down to the ms: rounded up, the length would reach a millisecond into the next clip or past the file */
  return Number.isFinite(sec) ? Math.floor(sec * 1000 + 1e-6) / 1000 : undefined;
}

/** A clip whose picture can be placed and dressed in film.html: a page, a video or a still, written there. */
function isPicture(b: TimelineBlock): boolean {
  return (b.kind === 'mg' || b.kind === 'video') && b.loc != null && parseFilmDocLoc(b.loc) != null;
}

type ClipTarget = { loc: string; css: string; look: ClipLook | null };

/** A clip's CSS property: its own `style`'s, else what the film's CSS gives it (its classes), as the player measured. */
function clipRead(tg: ClipTarget): LookRead {
  const measured: Record<string, string | undefined> = {
    'object-fit': tg.look?.fit, 'object-position': tg.look?.position, 'border-radius': tg.look?.radius, opacity: tg.look?.opacity,
    'mix-blend-mode': tg.look?.blend, 'clip-path': tg.look?.clip, filter: tg.look?.filter,
  };
  return (prop) => declared(tg.css, prop) ?? measured[prop];
}

/**
 * A clip's style with `set` written. "None of mine" takes the declaration out — unless the clip has none and its
 * classes give it a look (a `.card` with round corners): then the neutral value is written over them.
 */
function clipCss(tg: ClipTarget, set: LookSet): string {
  const read = clipRead(tg);
  const resolved: LookSet = {};
  for (const [prop, v] of Object.entries(set)) {
    resolved[prop] = v == null && declared(tg.css, prop) === undefined && !isNeutral(prop, read(prop)) ? NEUTRAL[prop] ?? null : v;
  }
  return withDeclarations(tg.css, resolved);
}

/** A Look over clips' own CSS: written as their `style`, shown while dragged with onPreviewLook. */
function clipsLook(
  targets: readonly ClipTarget[],
  commit: (edits: ClipEdit[]) => void,
  onPreviewLook?: (clipLoc: string, css: string | null) => void,
): Look {
  return makeLook(targets, clipRead, {
    commit: (sets) => commit(sets.map(([tg, set]) => ({ loc: tg.loc, prop: 'style', value: clipCss(tg, set) || null }))),
    preview: (sets) => { for (const [tg, set] of sets) onPreviewLook?.(tg.loc, clipCss(tg, set)); },
    revert: () => { for (const tg of targets) onPreviewLook?.(tg.loc, null); },
  });
}

/**
 * One whole clip selected on the timeline. Every field writes back to the clip at `block.loc`; a clip without one
 * can only be looked at.
 */
function ClipPanel({
  block, onMain, speedFloor, geometry, stage, onEdit, onPreviewClip, onPreviewRemap, pageChangesOf, replaceEntries, templateSection, motionSection, musicEditSection, clipLookOf, onPreviewLook, fxClipOf, fxActions, onStartCrop, onEditMask, maskAsk,
  onMaskAsked, fades, manuals, curves, propsHostOf, playheadMs, transitions, paramKeyframes, generatorSection,
}: {
  /** 检查器「生成」分类（程序化影片）：选中渲出来的片段时把它的参数调回来重渲（GeneratorSection） */
  generatorSection?: React.ReactNode;
  fades?: ReadonlyMap<string, FadeMs>;
  manuals?: ReadonlyMap<string, readonly [boolean, boolean]>;
  curves?: ReadonlyMap<string, readonly [number, number]>;
  /** The film's channels (a clip's keyframes, the playhead, one undoable write), for the parameter rows' diamonds. */
  paramKeyframes?: ParamKeyframeHost;
  propsHostOf?: (block: TimelineBlock) => PropsHost | null;
  /** Every transition on the film (M2-3's `transitionsOf`), for the catalogue's transitions group. Read only. */
  transitions?: readonly EditPointTransition[];
  replaceEntries?: (block: TimelineBlock) => ContextMenuEntry[];
  /** The template of the library the picked clips all belong to, shown first (TemplateSection); null when they are not one template's. */
  templateSection?: (blocks: readonly TimelineBlock[]) => React.ReactNode;
  /** A clip's animation: how it comes in, goes out, moves while shown (ClipMotionSection); null when it takes none. */
  motionSection?: (block: TimelineBlock) => React.ReactNode;
  /** AI Music Editor for one sound clip: the panel lives in ProjectView (it needs the project path and playback). */
  musicEditSection?: MusicEditSection;
  block: TimelineBlock;
  /** On the main track, where the magnet acts. */
  onMain: boolean;
  /** How slow its speed can go without the magnet (FilmInspector speedFloorOf). */
  speedFloor?: number;
  geometry?: StageGeometry | null;
  /** The film's stage: with the clip's own size, where it lands when it is not on screen to measure. */
  stage: { w: number; h: number };
  badges?: readonly string[] | undefined;
  onEdit?: (edits: ClipEdit[]) => Promise<string | null>;
  onPreviewClip?: (clipLoc: string, patch: Partial<MgTransform> | null) => void;
  onPreviewRemap?: (clipLoc: string, remap: ClipTimeRemap | null) => void;
  pageChangesOf?: (clipLoc: string) => PageChanges | null;
  clipLookOf?: (clipLoc: string) => { css: string; look: ClipLook | null; cls?: string } | null;
  onPreviewLook?: (clipLoc: string, css: string | null) => void;
  fxClipOf?: (loc: string) => Readonly<Record<string, unknown>> | null;
  fxActions?: FxPanelActions;
  onStartCrop?: () => void;
  onEditMask?: (session: MaskSession | null) => void;
  maskAsk?: { shape: MaskShape | 'none'; n: number } | null;
  onMaskAsked?: () => void;
  playheadMs?: number;
}) {
  const t = useT();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const loc = block.loc;
  const editable = Boolean(loc && onEdit);
  const docLoc = loc != null && parseFilmDocLoc(loc) != null;
  const readPageChanges = React.useCallback(() => (pageChangesOf && loc ? pageChangesOf(loc) : null), [pageChangesOf, loc]);
  /** Written; what comes back says why not (null: it was). */
  const commit = (edits: ClipEdit[]): Promise<string | null> => {
    if (!onEdit || !edits.length) return Promise.resolve(null);
    setRefusal(null);
    return onEdit(edits).then((failed) => {
      if (!failed) return null;
      /* the picture must not keep a place or a look the film does not have */
      if (loc && edits.some((e) => e.prop === 'box')) onPreviewClip?.(loc, null);
      if (loc && edits.some((e) => e.prop === 'style')) onPreviewLook?.(loc, null);
      setRefusal(plainClipRefusal(failed));
      return failed;
    });
  };
  const what = clipWhat(block);
  /* a data chart (its spec on the clip's data-chart attrs): the panel below edits it whole */
  const chart = chartOf(block);
  const picture = isPicture(block);
  const own = block.size ?? null;
  const geo = geometry ?? (own ? computedGeometry(block, own, stage) : null);
  const lookOf = picture && clipLookOf && loc ? clipLookOf(loc) : null;
  /* a filter on a track of its own grades what is under it (FilterLayerSection): no look of its own */
  const target: ClipTarget | null = lookOf && loc && !isFilterLayer(block.src) ? { loc, css: lookOf.css, look: lookOf.look } : null;
  const look = target ? clipsLook([target], commit, onPreviewLook) : null;
  /* the same host while the same clip is in hand: the section reads the page again when its overrides change */
  const propsHost = React.useMemo(
    () => (block.kind === 'mg' && docLoc && propsHostOf ? propsHostOf(block) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [propsHostOf, block.clipId, block.kind, docLoc],
  );
  /* An audio clip's one sound section is the effect chain's (fixed volume, channel volume and panner cards plus
     the audio-FX chain). Keeping the separate Sound section for it duplicated 音量 with the same field and unit. */
  const soundClip = block.kind === 'voice' || block.kind === 'music' || block.kind === 'sfx';
  const fxClipHere = fxActions && fxClipOf && loc && docLoc ? fxClipOf(loc) : null;
  /* A detached video sound still carries the picture's `.mp4` src; the block's kind is what says it is a sound. */
  const audioFxPanel = Boolean(fxClipHere) && (soundClip || filmClipKind(block.src ?? '') === 'audio');

  return (
    /* a line of words of the library's text component remembers its own category, Text the first time */
    <InspectorWorkspace kind={isTextClip(block.src) ? 'text' : what}>
      {refusal ? (
        <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} />
      ) : null}
      {/* 生成（程序化影片）：这条片段是生成器渲出来的，就把它的模板与参数调回来（GeneratorSection 认片段 src） */}
      {generatorSection}
      {!editable ? (
        <p className="mx-3 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
          {t('inspector.noEdit')}
        </p>
      ) : (
        <>
          {/* a page's properties first: what it offers to change */}
          {/* a line of words of the library's text component: its own text, word art and motion; any other page its properties */}
          {/* a template of the library first: its places, its words, picked whole */}
          {templateSection?.([block])}
          {/* a data chart's editor, first of all: its data, its words, its look, its motion (lib/chart) */}
          {chart && loc ? (
            <ChartEditorPanel
              spec={chart.spec}
              problems={chart.problems}
              editable={chart.spec.editable && editable}
              onChange={(next) => {
                const attrs = withChartAttrs(block.attrs, next);
                void commit([{ loc, prop: 'attrs', value: attrs as unknown as Record<string, unknown> }]);
              }}
            />
          ) : null}
          {isFilterLayer(block.src) && lookOf && loc ? (
            <FilterLayerSection css={lookOf.css} onPreview={(css) => onPreviewLook?.(loc, css)}
              onCommit={(css) => commit([{ loc, prop: 'style', value: css }])} />
          ) : null}
          {propsHost && isTextClip(block.src) ? (
            <TextInspector host={propsHost} boxH={geo?.h} commit={(next) => commit([{ loc: loc!, prop: 'overrides', value: (next.length ? next : null) as unknown as Record<string, unknown> | null }])} />
          ) : propsHost ? (
            <PropertiesSection host={propsHost} commit={(next) => commit([{ loc: loc!, prop: 'overrides', value: next as unknown as Record<string, unknown> | null }])} />
          ) : null}
          {picture && own && geo ? (
            <ClipPositionSection
              t={t}
              loc={loc!}
              page={block.kind === 'mg'}
              own={own}
              placed={block.box != null}
              geometry={geo}
              value={clipTransform(block, own, stage)}
              onCommit={commit}
              {...(onPreviewClip ? { onPreview: (patch: Partial<MgTransform> | null) => onPreviewClip(loc!, patch) } : {})}
              {...(paramKeyframes ? { keyframes: paramKeyframes } : {})}
              lengthSecs={(block.endMs - block.startMs) / 1000}
            />
          ) : null}
          {/* the fades right under the place: used on most clips */}
          {docLoc && block.clipId ? <FadeSection t={t} blocks={[block]} fades={fades} manuals={manuals} curves={curves} commit={commit} /> : null}
          {/* how it comes in, goes out and moves while shown */}
          {motionSection?.(block)}
          {/* FX: video/pictures get motion + standard effects, sounds get the sound tab (no duplicate sections) */}
          {fxActions && fxClipOf && loc && docLoc ? (() => {
            const clip = fxClipOf(loc);
            if (!clip) return null;
            const kind: MediaKind = soundClip ? 'audio' : block.kind === 'mg' ? 'mg' : block.kind === 'video' ? 'video' : 'image';
            return kind === 'audio' ? (
              <>
                <EffectChainPanel variant="sound" loc={loc} clip={clip} kind={kind} actions={fxActions} disabled={!editable}
                  extra={blockHasAudioFx(block) ? <AudioFxChain block={block} commit={commit} disabled={!editable} /> : null} />
                {musicEditSection ? musicEditSection(block, clip, commit) : null}
              </>
            ) : (
              <>
                <EffectChainPanel variant="motion" loc={loc} clip={clip} kind={kind} actions={fxActions} disabled={!editable} transitions={transitions} />
                <EffectChainPanel variant="effects" loc={loc} clip={clip} kind={kind} actions={fxActions} disabled={!editable} transitions={transitions} />
              </>
            );
          })() : null}
          {look ? (
            <>
              <CropSection
                look={look}
                t={t}
                fit={block.kind === 'video'}
                framing={block.kind === 'video'}
                box={geo ? { w: geo.w, h: geo.h } : null}
                own={own}
                /* cropping on the picture is a video's or a still's (a page, a sticker, crops by its numbers here) */
                {...(onStartCrop && block.kind === 'video' ? { onStartCrop } : {})}
                /* the fit is the clip's box as much as its CSS: contain, cover and fill are sizes (lib/clip-fit) */
                {...(block.kind === 'video' && own ? { onFit: (mode: 'contain' | 'cover' | 'fill') => {
                  const css = lookOf?.css ?? '';
                  const next = fitBoxFor(own, stage, block.box ?? null, fitModeOf(declared(css, 'object-fit')), mode);
                  const style = withDeclarations(css, { 'object-fit': mode });
                  const edits: ClipEdit[] = [{ loc: loc!, prop: 'style', value: style || null }];
                  if (next) {
                    const box = writtenFitBox(next, stage);
                    edits.unshift({ loc: loc!, prop: 'box', value: box as unknown as Record<string, unknown> | null });
                  }
                  void commit(edits);
                } } : {})}
              />
              <MaskSection
                look={look}
                t={t}
                box={geo ? { w: geo.w, h: geo.h } : null}
                target={{ kind: 'clip', clipLoc: target!.loc }}
                {...(onEditMask ? { onEditMask } : {})}
                {...(maskAsk ? { ask: maskAsk } : {})}
                {...(onMaskAsked ? { onAsked: onMaskAsked } : {})}
              />
              <AppearanceSection look={look} t={t} radius />
              <StrokeSection look={look} t={t} />
              <EffectsSection look={look} t={t} />
              <FilterSection look={look} t={t} />
              <AdjustSection look={look} t={t} />
            </>
          ) : null}
          {block.anchor?.move || block.anchor?.resize === 'end' ? <TimingSection t={t} block={block} onMain={onMain} {...(speedFloor != null ? { speedFloor } : {})} {...(playheadMs != null ? { playheadMs } : {})} commit={commit} {...(onPreviewRemap ? { onPreviewRemap } : {})} /> : null}
          {blockHasVolume(block) && !audioFxPanel ? (
            <Section id="sound" title={t('inspector.sound')}>
              <VolumeField value={linearVolumeOf(block)} t={t} onCommit={(apply) => commit(volumeEdits([block], apply))}
                diamond={paramKeyframes && loc ? (
                  <VolumeKeyframeDiamond block={block} loc={loc} t={t} host={paramKeyframes} lengthSecs={(block.endMs - block.startMs) / 1000} />
                ) : null} />
              {blockHasAudioFx(block) ? <AudioFxChain block={block} commit={commit} disabled={!editable} /> : null}
            </Section>
          ) : null}
          {block.kind === 'mg' && docLoc && pageChangesOf ? (
            <PageChangesSection
              read={readPageChanges}
              /* the clip's own entry (its fades) is not a change inside the page: it stays */
              onRemove={(list) => {
                const own = readPageChanges()?.own ?? [];
                const next = [...own, ...list];
                commit([{ loc: loc!, prop: 'overrides', value: next.length ? next as unknown as Record<string, unknown> : null }]);
              }}
              t={t}
            />
          ) : null}
          {block.src && replaceEntries && block.clipId ? (
            <Section id="source" title={t('inspector.workspace.source')}>
              <p className="break-all text-[11px] text-[var(--text-muted)]">{block.src}</p>
              <ReplaceButton block={block} entries={replaceEntries} t={t} />
            </Section>
          ) : null}
          {target && lookOf ? (
            <AdvancedSection
              t={t}
              css={rawDeclarations(target.css)}
              onCommit={(set) => commit([{ loc: target.loc, prop: 'style', value: withDeclarations(target.css, set) || null }])}
              {...(lookOf.cls != null ? {
                cls: { value: lookOf.cls, onCommit: (next: string | null) => commit([{ loc: target.loc, prop: 'class', value: next }]) },
              } : {})}
            />
          ) : null}
        </>
      )}
    </InspectorWorkspace>
  );
}

/** A clip's Replace: another file of the project in its place, or one from this computer (use-editor-tools). */
function ReplaceButton({ block, entries, t }: { block: TimelineBlock; entries: (block: TimelineBlock) => ContextMenuEntry[]; t: T }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number; items: ContextMenuEntry[] } | null>(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        onClick={() => {
          if (menu) { setMenu(null); return; }
          const r = ref.current!.getBoundingClientRect();
          setMenu({ x: r.right, y: r.bottom + 4, top: r.top - 4, items: entries(block) });
        }}
        className="flex h-6 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-field)] hover:text-[var(--text)]"
      >
        <Replace size={12} />
        {t('editorTools.replaceButton')}
      </button>
      {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} align="end" dense items={menu.items} trigger={ref} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/**
 * Start, length, in point and speed, as timecodes (frames at the project's rate, as the player counts them) or seconds;
 * and the source bar: the whole file, the part the clip plays drawn on it — dragged, the clip plays another part of
 * its file in the same place (a slip); its ends dragged, it is trimmed.
 *
 * `at` is written the way dragging writes it, from the parent window; `end` is `in point + length` in source time
 * when there is an in point, else (a still) the right edge in the parent window.
 */
function TimingSection({ t, block, onMain, speedFloor, commit, onPreviewRemap, playheadMs }: {
  t: T;
  block: TimelineBlock;
  onMain: boolean;
  /** How slow its speed can go without the magnet, the clips linked to it counted (FilmInspector speedFloorOf). */
  speedFloor?: number;
  commit: (edits: ClipEdit[]) => Promise<string | null> | void;
  onPreviewRemap?: (loc: string, remap: ClipTimeRemap | null) => void;
  playheadMs?: number;
}) {
  const [unit, setUnit] = useTimeUnit();
  const loc = block.loc!;
  const parentSec = (block.anchor?.parentStartMs ?? 0) / 1000;
  const durSec = (block.endMs - block.startMs) / 1000;
  /* the timeline's magnet, on the main track: a longer clip pushes the next one along (a ripple), so the next one is
     no limit */
  const magnet = useTimelinePrefs().magnet && onMain;
  const maxDurSec = longestSec(block, durSec, magnet);
  const k = block.speed ?? 1;
  /* slowed down, the clip gets longer on the film: without the magnet, no slower than fits before the next clip, and
     the clips linked to it before theirs (they take the speed too) */
  const fitSpeed = speedFloor ?? (block.nextMs != null && block.nextMs > block.startMs
    ? Math.ceil(((durSec * k) / ((block.nextMs - block.startMs) / 1000)) * 100) / 100
    : FILM_SPEED_MIN);
  const minSpeed = magnet ? FILM_SPEED_MIN : Math.max(FILM_SPEED_MIN, fitSpeed);
  const trimFrom = block.anchor?.trimFrom;
  const curve = block.speedCurve;
  const remap = block.timeRemap;
  const trimTo = (block.trimTo ?? block.sourceDurMs ?? 0) / 1000;
  const curveSourceLength = trimFrom != null ? Math.max(0, trimTo - trimFrom) : 0;
  const sourceSpan = remap ? remap.keyframes.at(-1)?.srcTime ?? durSec * k : curve ? curveSourceLength : durSec * k;
  const timecode = unit === 'timecode';
  /* a frame of the project's rate: the step of the arrows on a time field, and what a typed `12f` counts in */
  const fps = useTimecodeFps();
  const time = {
    ctx: { time: true, fps },
    step: 1 / fps,
    ...(timecode ? { format: (s: number) => formatTimecode(s * 1000) } : { unit: 's' }),
  };
  /* the clip keeps its length, so the in point goes as far as the source left after the clip: further, its end would
     pass the end of the file. A clip that plays all of its file has nowhere to slip. */
  const inMax = trimFrom == null ? 0 : remap
    ? round3(Math.max(0, (block.sourceDurMs != null ? block.sourceDurMs / 1000 : trimTo) - sourceSpan))
    : curve
      ? round3(Math.max(0, (block.sourceDurMs != null ? block.sourceDurMs / 1000 : trimTo) - curveSourceLength))
      : block.room?.tailMs != null
        ? round3(trimFrom + (block.room.tailMs / 1000) * k)
        : round3(Math.max(0, trimFrom + durSec * k - 0.01));
  const wholeFile = trimFrom != null && trimFrom <= 0 && inMax <= 0;
  const slipTo = (n: number) => {
    /* the in point slips the source, it does not change the length: the clip stays where and as long as it is */
    const span = sourceSpan;
    const nextCurve = curve ? curveWindow(curve, n, n + span, durSec) : null;
    if (curve && !nextCurve) return;
    commit([
      { loc, prop: 'start', value: round3(n), from: round3(trimFrom!) },
      { loc, prop: 'end', value: round3(n + span), from: round3(trimFrom! + span) },
      ...(nextCurve ? [{ loc, prop: 'speedCurve', value: nextCurve, from: curve }] : []),
    ].filter((e) => JSON.stringify(e.value) !== JSON.stringify(e.from)));
  };
  const lengthTo = (n: number) => {
    if (remap && trimFrom != null) {
      const next = cropTimeRemap(remap, 0, n, curveSourceLength);
      if (next) commitRemap(next);
      return;
    }
    if (curve && trimFrom != null) {
      const local = curveSourceAtTime(curve, curveSourceLength, n);
      const next = curveWindow(curve, 0, local);
      if (!next) return;
      commit([
        { loc, prop: 'speedCurve', value: next },
        { loc, prop: 'end', value: round3(trimFrom + local), from: round3(trimTo) },
      ]);
      return;
    }
    /* `time=[start,end]` is a window in source time: with an in point, push `end` and keep the in point. A still has
       no window; its `end` is the right edge on the film. A film second of a sped-up clip is `speed` of its source. */
    commit(trimFrom != null
      ? [{
        loc,
        prop: 'end',
        value: Math.min(round3(trimFrom + n * k), block.sourceDurMs != null ? block.sourceDurMs / 1000 : Infinity),
        from: round3(trimFrom + durSec * k),
      }]
      : [{ loc, prop: 'end', value: round3(block.startMs / 1000 - parentSec + n), from: round3(block.endMs / 1000 - parentSec) }]);
  };
  const canSpeed = (block.kind === 'video' || block.kind === 'voice' || block.kind === 'music' || block.kind === 'sfx') && !(block.src && filmSrcIsStill(block.src));
  const commitCurve = (next: { at: number; speed: number }[] | null) => {
    if (!next) {
      if (!curve) return;
      commit([
        { loc, prop: 'speedCurve', value: null },
        { loc, prop: 'speed', value: k },
      ]);
    } else commit([
      { loc, prop: 'speedCurve', value: next },
      ...(remap ? [{ loc, prop: 'timeRemap', value: null, from: remap }] : []),
    ]);
  };
  const commitRemap = (next: ClipTimeRemap | null) => {
    const edits = timeRemapClipEdits(block, timeRemapForBlock(block, next));
    if (!edits.length) {
      onPreviewRemap?.(loc, null);
      return;
    }
    const result = commit(edits);
    void Promise.resolve(result).then(
      () => onPreviewRemap?.(loc, null),
      () => onPreviewRemap?.(loc, null),
    );
  };
  const remapPasteAt = playheadMs != null ? timeRemapPasteOutTime(playheadMs, block) : undefined;
  return (
    <Section
      id={TIMING_SECTION_ID}
      title={t('inspector.timing')}
      aside={(
        <div role="radiogroup" aria-label={t('inspector.timeUnit')} className="flex h-5 items-center rounded-[6px] bg-[var(--bg-field)] p-px text-[10px]">
          {(['timecode', 'seconds'] as const).map((u) => (
            <button
              key={u}
              type="button"
              role="radio"
              aria-checked={unit === u}
              title={t(u === 'timecode' ? 'inspector.timeTimecode' : 'inspector.timeSeconds')}
              onClick={() => setUnit(u)}
              className={`h-[18px] rounded-[6px] px-1.5 font-medium transition ${unit === u ? 'bg-[var(--bg-panel)] text-[var(--text)]' : 'text-[var(--text-faint)] hover:text-[var(--text)]'}`}
            >
              {u === 'timecode' ? 'TC' : 's'}
            </button>
          ))}
        </div>
      )}
    >
      <Row>
        {block.anchor?.move ? (
          <NumField
            label={t('inspector.at')}
            prefix={<ArrowRightToLine size={11} />}
            value={round3(block.startMs / 1000 - parentSec)}
            min={0}
            {...time}
            onCommit={(n) => commit([{ loc, prop: 'at', value: round3(n), from: round3(block.startMs / 1000 - parentSec) }])}
          />
        ) : <span />}
        {block.anchor?.resize === 'end' ? (
          <NumField
            label={t('inspector.duration')}
            prefix={<MoveHorizontal size={11} />}
            value={round3(durSec)}
            min={1 / fps}
            {...(maxDurSec != null && !remap ? { max: maxDurSec } : {})}
            {...time}
            onCommit={lengthTo}
          />
        ) : <span />}
      </Row>
      {trimFrom != null ? (
        <Row>
          <NumField
            label={t('inspector.inPoint')}
            prefix={<Scissors size={11} />}
            value={round3(trimFrom)}
            min={0}
            max={inMax}
            disabled={wholeFile}
            {...time}
            onCommit={slipTo}
          />
          <span />
        </Row>
      ) : null}
      {trimFrom != null && canSpeed && !curve && !remap ? (
        <SpeedField
          key={block.clipId ?? block.id}
          t={t}
          id={block.clipId ?? block.id}
          speed={k}
          min={minSpeed}
          lengthMs={block.endMs - block.startMs}
          /* the source range stays; the clip gets shorter or longer on the film (its sound keeps its pitch) */
          onCommit={(next) => commit([{ loc, prop: 'speed', value: next, from: k }])}
        />
      ) : null}
      {trimFrom != null && canSpeed && curveSourceLength > 0 ? (
        <TimeRemapField
          t={t}
          remap={remap}
          sourceLength={curveSourceLength}
          lengthMs={block.endMs - block.startMs}
          {...(remapPasteAt != null ? { atOutTime: remapPasteAt } : {})}
          onCommit={commitRemap}
          {...(onPreviewRemap ? { onPreview: (next) => onPreviewRemap(loc, next) } : {})}
        />
      ) : null}
      {trimFrom != null && canSpeed && curveSourceLength > 0 ? (
        <button type="button" role="switch" aria-checked={reversedNow({ timeRemap: remap })} data-inspector-reverse={reversedNow({ timeRemap: remap }) ? '1' : '0'}
          /* a clip at its own speed (or on a curve) cannot take a reversed mapping: the rate would be overwritten */
          disabled={!remap && (Boolean(curve) || Math.abs(k - 1) > 0.0005)}
          title={!remap && (Boolean(curve) || Math.abs(k - 1) > 0.0005) ? t('timeline.reverseSpeed') : undefined}
          className="flex items-center justify-between gap-2 text-[11px] text-[var(--text)] disabled:opacity-45"
          onClick={() => commitRemap(reverseNextRemap(remap, curveSourceLength, block.clipId ?? ''))}>
          <span className="flex items-center gap-1.5"><RotateCcw size={12} aria-hidden />{t('inspector.reverse')}</span>
          <span aria-hidden className={`relative h-4 w-7 shrink-0 rounded-full ${reversedNow({ timeRemap: remap }) ? 'bg-[var(--switch-on)]' : 'bg-[var(--bg-field)] ring-1 ring-inset ring-[var(--border)]'}`}>
            <span className={`absolute top-[3px] h-2.5 w-2.5 rounded-full transition-all ${reversedNow({ timeRemap: remap }) ? 'left-[15px] bg-white' : 'left-[3px] bg-[var(--text-faint)]'}`} />
          </span>
        </button>
      ) : null}
      {trimFrom != null && canSpeed && !remap ? (
        <SpeedCurveField
          t={t}
          curve={curve ? [...curve] : undefined}
          sourceLength={curveSourceLength}
          speed={k}
          lengthMs={block.endMs - block.startMs}
          onCommit={commitCurve}
        />
      ) : null}
      {wholeFile ? (
        <p data-in-point-limit="" className="px-0.5 text-[11px] leading-snug text-[var(--text-faint)]">
          {t('inspector.inPointWhole')}
        </p>
      ) : null}
      {/* why it cannot get slower: the next clip; the magnet would push it along instead */}
      {trimFrom != null && canSpeed && !curve && !remap && !magnet && minSpeed > FILM_SPEED_MIN ? (
        <p data-speed-limit="" className="px-0.5 text-[11px] leading-snug text-[var(--text-faint)]">
          {t('inspector.speedLimit').replace('{n}', String(minSpeed))}
        </p>
      ) : null}
      {trimFrom != null && block.sourceDurMs != null && block.sourceDurMs > 0 && block.anchor?.resize === 'end' && !block.anchor.still && !curve && !remap ? (
        <SourceBar t={t} block={block} timecode={timecode} onSlip={slipTo} onCommit={commit} maxDurSec={maxDurSec} />
      ) : null}
    </Section>
  );
}

/** The slider's resolution: places along it, from the slowest speed to the fastest. */
const SPEED_PLACES = 1000;
/**
 * The clip whose speed slider was last moved by a key, and when: the section is drawn again as the write lands (the
 * clip is read again), and the slider, new, takes the keyboard back so the next key goes on from there.
 */
let speedKeyed: { id: string; at: number } | null = null;

/**
 * A clip's speed, as editors give it: a slider on a log scale (0.1× to 1× takes as much room as 10× to 100×) with its
 * stops marked, and the number beside it for an exact one. Dragged, it says the speed and how long the clip lasts then,
 * and writes nothing; let go, it is written once (one undo step), and shown until the clip has it. A click on the
 * slider alone moves nothing (a stop is a click away); a double-click puts it back to 1×, as the reset does. Its keys
 * (arrows, Page Up / Down, Home, End) write 400 ms after the last. Never slower than `min` (the clip after it, or after
 * a clip linked to it, without the magnet).
 */
function SpeedField({ t, id, speed, min, lengthMs, onCommit }: {
  t: T;
  /**
   * The clip's id in film.html (it stays when the timeline numbers its tracks again): the keyboard comes back to the
   * slider of the same clip (speedKeyed).
   */
  id: string;
  speed: number;
  min: number;
  /** How long the clip lasts on the film now (ms). */
  lengthMs: number;
  /** Writes it; what comes back says why not (null: it was written). */
  onCommit: (speed: number) => Promise<string | null> | void;
}) {
  const [slide, setSlide] = React.useState<number | null>(null);
  /* the keys' write, waiting for the last of them */
  const keyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressX = React.useRef<number | null>(null);
  /* the speed being written: shown until the clip has it, or the write is refused */
  const writing = React.useRef<number | null>(null);
  const rangeRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    if (speedKeyed?.id === id && performance.now() - speedKeyed.at < 2000 && document.activeElement === document.body) rangeRef.current?.focus();
    return () => { if (keyTimer.current) clearTimeout(keyTimer.current); };
  }, [id]);
  /* the clip's speed changed (written, undone, another edit): it is what is shown */
  React.useEffect(() => { writing.current = null; setSlide(null); }, [speed]);
  const fit = (n: number) => Math.min(FILM_SPEED_MAX, Math.max(min, roundSpeed(n)));
  const fitTyped = (n: number) => Math.min(FILM_SPEED_MAX, Math.max(min, exactSpeed(n)));
  const settle = (n: number | null) => {
    if (keyTimer.current) { clearTimeout(keyTimer.current); keyTimer.current = null; }
    if (n == null || Math.abs(n - speed) < 1e-9) { setSlide(null); return; }
    setSlide(n);
    writing.current = n;
    void Promise.resolve(onCommit(n)).then(() => {
      if (writing.current !== n) return;
      writing.current = null;
      setSlide(null);
    });
  };
  const shown = slide ?? speed;
  const clip = { startMs: 0, endMs: lengthMs, speed };
  const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;
  const at = (n: number) => `${speedPosition(n) * 100}%`;
  const one = speedPosition(1);
  const pos = speedPosition(shown);
  const floor = speedPosition(min);
  return (
    <div data-speed-field="" className="flex flex-col gap-1">
      <SubLabel
        aside={(
          <span className="flex items-center gap-1">
            {/* how long the clip lasts: now, and at the speed in hand */}
            <span data-speed-length="" className="tabular-nums">
              {slide != null && Math.abs(slide - speed) > 1e-9 ? (
                <>{secs(lengthMs)} → <span className="text-[var(--text)]">{secs(lengthAtSpeed(clip, slide))}</span></>
              ) : secs(lengthMs)}
            </span>
            {speed !== 1 && slide == null ? (
              <SectionAction label={t('inspector.speedReset')} onClick={() => settle(fit(1))}><RotateCcw size={11} /></SectionAction>
            ) : null}
          </span>
        )}
      >
        <span className="flex items-center gap-1"><Gauge size={11} />{t('inspector.speed')}</span>
      </SubLabel>
      <div className="grid items-center gap-2" style={{ gridTemplateColumns: 'minmax(0,1fr) 56px' }}>
        <div className="relative pb-[13px]">
          <div className="relative flex h-[22px] items-center">
            <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[var(--border-strong)]">
              {/* slower than the clip after it lets it be: out of reach */}
              {floor > 0 ? <div className="absolute inset-y-0 left-0 rounded-l-full bg-[var(--bg-field)]" style={{ width: `${floor * 100}%` }} /> : null}
              <div className="absolute inset-y-0 rounded-full bg-[var(--text-muted)]" style={{ left: `${Math.min(one, pos) * 100}%`, width: `${Math.abs(pos - one) * 100}%` }} />
              {SPEED_STOPS.map((s) => (
                <div key={s} className="absolute -top-[3px] h-[9px] w-px bg-[var(--text-faint)]" style={{ left: at(s) }} />
              ))}
            </div>
            <input
              ref={rangeRef}
              type="range"
              min={0}
              max={SPEED_PLACES}
              step={1}
              value={Math.round(pos * SPEED_PLACES)}
              aria-label={t('inspector.speed')}
              aria-valuetext={speedText(shown)}
              onChange={(e) => setSlide(fit(speedAtPosition(Number(e.target.value) / SPEED_PLACES)))}
              onPointerDown={(e) => { pressX.current = e.clientX; }}
              /* dragged: written. A click alone moves nothing: the first click of a double-click (back to 1×) must not
                 write a speed of its own, which would be a second undo step */
              onPointerUp={(e) => {
                const dragged = pressX.current != null && Math.abs(e.clientX - pressX.current) >= 3;
                pressX.current = null;
                if (dragged) settle(slide);
                else setSlide(null);
              }}
              onPointerCancel={() => { pressX.current = null; setSlide(null); }}
              onKeyDown={(e) => {
                const to = sliderKeyPosition(e.key, speedPosition(slide ?? speed), e.shiftKey);
                if (to == null) return;
                e.preventDefault();
                speedKeyed = { id, at: performance.now() };
                const next = fit(speedAtPosition(to, 0));
                setSlide(next);
                if (keyTimer.current) clearTimeout(keyTimer.current);
                keyTimer.current = setTimeout(() => settle(next), 400);
              }}
              /* the keys' write not made yet: made now */
              onBlur={() => { if (keyTimer.current) settle(slide); }}
              onDoubleClick={() => settle(fit(1))}
              className={`relative h-[22px] w-full cursor-pointer appearance-none bg-transparent
                [&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:bg-transparent
                [&::-webkit-slider-thumb]:-mt-[4.5px] [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--bg-panel)] [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_var(--border-strong),0_1px_3px_rgba(0,0,0,0.25)]
                [&::-moz-range-track]:h-[3px] [&::-moz-range-track]:bg-transparent
                [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[var(--bg-panel)] [&::-moz-range-thumb]:shadow-[0_0_0_1px_var(--border-strong),0_1px_3px_rgba(0,0,0,0.25)]`}
            />
          </div>
          {/* the stops, each a click away; the ends kept inside the slider */}
          {SPEED_STOPS.map((s, i) => (
            <button
              key={s}
              type="button"
              tabIndex={-1}
              disabled={s < min}
              data-speed-stop={s}
              onClick={() => settle(fit(s))}
              className="absolute bottom-0 text-[10px] leading-[12px] tabular-nums text-[var(--text-faint)] transition hover:text-[var(--text)] disabled:cursor-default disabled:opacity-40 disabled:hover:text-[var(--text-faint)]"
              style={{ left: at(s), transform: i === 0 ? 'none' : i === SPEED_STOPS.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)' }}
            >
              {speedText(s)}
            </button>
          ))}
        </div>
        <div className="self-start">
          <NumField
            bare
            label={t('inspector.speed')}
            value={shown}
            unit="×"
            step={0.1}
            min={min}
            max={FILM_SPEED_MAX}
            onPreview={(n) => setSlide(fitTyped(n))}
            onRevert={() => setSlide(null)}
            onCommit={(n) => settle(fitTyped(n))}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The whole source file as a bar, and the part the clip plays as a window on it. The window dragged is a slip: the
 * in point moves, the clip keeps its length and its place. Its left end dragged trims the head as the timeline does
 * (the in point and the start move together, the end stays); its right end trims the tail. Kept inside the file and
 * short of the next clip.
 */
function SourceBar({ t, block, timecode, onSlip, onCommit, maxDurSec }: {
  t: T;
  block: TimelineBlock;
  timecode: boolean;
  onSlip: (inSec: number) => void;
  onCommit: (edits: ClipEdit[]) => void;
  maxDurSec: number | undefined;
}) {
  const bar = React.useRef<HTMLDivElement | null>(null);
  const k = block.speed ?? 1;
  const total = block.sourceDurMs! / 1000;
  const inS = block.anchor!.trimFrom!;
  const span = ((block.endMs - block.startMs) / 1000) * k;
  const minSpan = k / timecodeFps();
  const [drag, setDrag] = React.useState<{ mode: 'slip' | 'head' | 'tail'; x: number; a: number; b: number } | null>(null);
  const a = drag?.a ?? inS;
  const b = drag?.b ?? inS + span;
  const label = (s: number) => (timecode ? formatTimecode(s * 1000) : `${round1(s)}s`);
  /* the head pulled out goes no further back than the film's start (the start moves with it) */
  const atSec = (block.startMs - (block.anchor?.parentStartMs ?? 0)) / 1000;
  const headFloor = block.anchor?.move ? Math.max(0, inS - atSec * k) : inS;
  const tailCeil = Math.min(total, maxDurSec != null ? inS + maxDurSec * k : total);
  const place = (mode: 'slip' | 'head' | 'tail', rawDx: number) => {
    /* by whole frames of the film, as the timeline moves an edge */
    const dxSec = Math.round(rawDx / minSpan) * minSpan;
    if (mode === 'slip') {
      const na = Math.max(0, Math.min(total - span, inS + dxSec));
      return { a: na, b: na + span };
    }
    if (mode === 'head') return { a: Math.max(headFloor, Math.min(inS + span - minSpan, inS + dxSec)), b: inS + span };
    return { a: inS, b: Math.max(inS + minSpan, Math.min(tailCeil, inS + span + dxSec)) };
  };
  const start = (mode: 'slip' | 'head' | 'tail') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ mode, x: e.clientX, a: inS, b: inS + span });
  };
  const secPerPx = () => total / Math.max(1, bar.current?.clientWidth ?? 1);
  /* the ends sit inside the window: their events must not reach it as well (a trim written twice) */
  const move = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!drag) return;
    setDrag({ ...drag, ...place(drag.mode, (e.clientX - drag.x) * secPerPx()) });
  };
  const end = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!drag) return;
    const next = place(drag.mode, (e.clientX - drag.x) * secPerPx());
    setDrag(null);
    if (Math.abs(next.a - inS) < 0.0005 && Math.abs(next.b - inS - span) < 0.0005) return;
    if (drag.mode === 'slip') { onSlip(round3(next.a)); return; }
    /* a trim is written as the timeline writes one (the in point and the start move together at the head) */
    const ms = (s: number) => (s / k) * 1000;
    onCommit(editsForMoves([{
      loc: block.loc!,
      anchor: block.anchor!,
      before: { startMs: block.startMs, endMs: block.endMs },
      after: drag.mode === 'head'
        ? { startMs: block.startMs + ms(next.a - inS), endMs: block.endMs }
        : { startMs: block.startMs, endMs: block.startMs + ms(next.b - inS) },
      speed: k,
      sourceDurMs: block.sourceDurMs!,
    }]));
  };
  const pct = (s: number) => `${(s / total) * 100}%`;
  return (
    <div className="flex flex-col gap-1 pt-0.5">
      <div
        ref={bar}
        role="group"
        aria-label={t('inspector.sourceBar')}
        className="relative h-[22px] rounded-[6px]"
        style={{ background: 'repeating-linear-gradient(90deg, var(--bg-field) 0 14px, transparent 14px 28px), var(--bg-field)' }}
      >
        <div
          onPointerDown={start('slip')}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={() => setDrag(null)}
          title={t('inspector.slipHint')}
          className={`absolute inset-y-0 touch-none rounded-[6px] bg-[var(--accent-soft)] ${drag?.mode === 'slip' ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{ left: pct(a), width: pct(b - a), boxShadow: 'inset 0 0 0 2px var(--text)' }}
        >
          <span onPointerDown={start('head')} onPointerMove={move} onPointerUp={end} title={t('inspector.trimHead')}
            className="absolute inset-y-0 -left-1 w-2.5 cursor-ew-resize touch-none" />
          <span onPointerDown={start('tail')} onPointerMove={move} onPointerUp={end} title={t('inspector.trimTail')}
            className="absolute inset-y-0 -right-1 w-2.5 cursor-ew-resize touch-none" />
        </div>
      </div>
      <div className="flex justify-between font-mono text-[10px] tabular-nums text-[var(--text-faint)]">
        <span>{label(a)} – {label(b)}</span>
        <span>{label(total)}</span>
      </div>
    </div>
  );
}

/** Volume: dB (0 = as is) on a slider, as the ear hears it; adjusted by ear, so dragging beats typing. */
function VolumeField({ value, onCommit, t, diamond }: {
  value: number | Mixed;
  onCommit: (apply: FieldApply) => void;
  t: T;
  /** The row's keyframe diamond, when the panel has the film's channels. */
  diamond?: React.ReactNode;
}) {
  const slider = (
    <SliderField
      label={t('inspector.gainDb')}
      value={value === MIXED ? MIXED : volumeToDb(value)}
      min={VOLUME_DB_MIN}
      max={VOLUME_DB_MAX}
      neutral={0}
      step={0.1}
      unit="dB"
      fieldWidth={72}
      onCommit={(_, apply) => onCommit(apply)}
    />
  );
  if (!diamond) return slider;
  return (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{slider}</div>
      {diamond}
    </div>
  );
}

/**
 * The volume row's diamond: a sound's keyframed loudness (`volumeCurve`) on its source clock. The format keeps its
 * first point at the source's start and its last strictly before the source ends, so the first press pins the level
 * now at the start and the last frame of the source cannot take one.
 */
function VolumeKeyframeDiamond({ block, loc, t, host, lengthSecs }: {
  block: TimelineBlock;
  loc: string;
  t: T;
  host: ParamKeyframeHost;
  lengthSecs: number;
}) {
  const fps = useTimecodeFps();
  const clip = host.clipOf(loc);
  if (!clip) return null;
  const time = clip.time ?? [];
  const sourceLength = time.length === 2 && Number.isFinite(time[0]!) && Number.isFinite(time[1]!)
    ? Math.max(0, time[1]! - time[0]!) : lengthSecs;
  const end = sourceLength > 0 ? sourceLength : lengthSecs;
  const channel = volumeChannelOf(clip);
  const atSource = channelSecondsOf(clip, 'source-local', host.filmSeconds);
  const at = Math.max(0, Math.min(atSource, Math.max(0, end - 0.001)));
  const gainDb = volumeToDb(linearVolumeOf(block));
  return (
    <KeyframeDiamond
      channel={channel}
      empty={{ clipId: clip.id ?? '', kind: 'volume', key: 'gainDb', label: 'volume', min: VOLUME_DB_MIN, max: VOLUME_DB_MAX, unit: 'dB', clock: 'source-local', points: [] }}
      value={channel ? channelValueAt(channel, at, clip) : gainDb}
      at={at}
      firstPoints={(pointAt, value) => firstVolumePoints(pointAt, value, end)}
      minPoints={2}
      {...(volumeTailBlocked(atSource, end, fps) ? { disabledReason: t('inspector.paramKeyframe.sourceEnd') } : {})}
      commit={(next) => host.commit(loc, next)}
      onSelect={(pointAt) => setKeyframeSelection({
        loc, clipId: clip.id ?? '', key: 'gainDb', ...(pointAt != null ? { at: pointAt } : {}),
      })}
      onSeek={(sourceAt) => host.seek?.(filmSecondsOf(clip, 'source-local', sourceAt))}
      {...(channel ? { onClear: () => host.clear?.(loc, channel) } : {})}
    />
  );
}

/** A clip's box as the stage's numbers, from its picture's own size `own` (see stage-clip). */
function clipTransform(block: TimelineBlock, own: MgBox, stage: { w: number; h: number }): MgTransform {
  return transformOf(block.kind === 'mg' ? 'page' : 'video', own, stage, block.box);
}

/**
 * Where a clip's box is when the clip is not on screen to be measured (the playhead elsewhere): from its own size and
 * its box, the same arithmetic the stage draws by, so the panel always speaks in stage pixels.
 */
function computedGeometry(block: TimelineBlock, own: MgBox, stage: { w: number; h: number }): StageGeometry {
  const t = clipTransform(block, own, stage);
  const b = clipFields(t, own);
  return { kind: 'clip', loc: block.loc ?? null, x: b.x, y: b.y, w: b.w, h: b.h, r: t.rotate, unit: 1, box: own, stage };
}

/**
 * What the person changed inside this page (text, styles, moves of its elements), one line each, with a way to undo
 * one. A change whose element the page no longer has (the agent rewrote the page) says so: it does nothing until the
 * element comes back, and undoing it is the way to clear it.
 */
function PageChangesSection({ read, onRemove, t }: {
  read: () => PageChanges | null;
  onRemove: (rest: FilmOverride[]) => void;
  t: T;
}) {
  /* the page says which changes lost their element when it reports its elements after a still frame, which comes
     after this panel opens: look again while it is open (a DOM attribute read, nothing more) */
  const [changes, setChanges] = React.useState(read);
  React.useEffect(() => {
    const id = window.setInterval(() => setChanges((prev) => {
      const next = read();
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    }), 1000);
    return () => window.clearInterval(id);
  }, [read]);
  if (!changes?.list.length) return null;
  const what = (o: FilmOverride) => [
    o.text != null && t('inspector.pageChangeText'),
    o.t && t('inspector.pageChangeMoved'),
    o.s != null && t('inspector.pageChangeScaled'),
    o.r != null && t('inspector.pageChangeRotated'),
    o.style && Object.keys(o.style).length && t('inspector.pageChangeStyled'),
  ].filter(Boolean).join(', ');
  return (
    <Section id="page-changes" title={t('inspector.pageChanges')}>
      <ul className="flex flex-col gap-1">
        {changes.list.map((o, i) => {
          const lost = changes.lost.includes(o.at ?? '');
          return (
            <li key={`${o.at}#${o.n ?? 0}`} className="flex min-w-0 items-center gap-1.5 text-[11px]">
              {lost ? <CircleAlert size={12} className="shrink-0 text-[var(--warn)]" aria-label={t('inspector.pageChangeLost')} /> : null}
              <span className="min-w-0 flex-1 truncate" title={lost ? `${o.at} · ${t('inspector.pageChangeLost')}` : o.at}>
                <span className="font-mono text-[var(--text)]">{o.at}{o.n ? ` (${o.n})` : ''}</span>
                <span className="text-[var(--text-muted)]"> · {lost ? t('inspector.pageChangeLost') : what(o)}</span>
              </span>
              <SectionAction label={t('inspector.pageChangeRemove')} onClick={() => onRemove(changes.list.filter((_, j) => j !== i))}>
                <X size={12} />
              </SectionAction>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** Each picture clip's place, for moving several together. */
type Placed = { block: TimelineBlock; loc: string; own: MgBox; value: MgTransform; x: number; y: number; w: number; h: number };

function placedOf(block: TimelineBlock, stage: { w: number; h: number }): Placed | null {
  if (!isPicture(block) || !block.size) return null;
  const value = clipTransform(block, block.size, stage);
  return { block, loc: block.loc!, own: block.size, value, ...clipFields(value, block.size) };
}

/**
 * Several clips: what they share. Their places move together (`+20` moves each by 20, a value typed puts each
 * there), they align to each other and space out evenly; their look and their volume change on all at once.
 * "Mixed" where they differ.
 */
function MultiClipPanel({
  blocks, onEdit, stage, clipLookOf, onPreviewLook, fades, manuals, curves, templateSection,
}: {
  fades?: ReadonlyMap<string, FadeMs>;
  manuals?: ReadonlyMap<string, readonly [boolean, boolean]>;
  curves?: ReadonlyMap<string, readonly [number, number]>;
  templateSection?: (blocks: readonly TimelineBlock[]) => React.ReactNode;
  blocks: readonly TimelineBlock[];
  onEdit?: (edits: ClipEdit[]) => Promise<string | null>;
  stage: { w: number; h: number };
  clipLookOf?: (clipLoc: string) => { css: string; look: ClipLook | null } | null;
  onPreviewLook?: (clipLoc: string, css: string | null) => void;
}) {
  const t = useT();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const commit = (edits: ClipEdit[]) => {
    if (!onEdit || !edits.length) return;
    setRefusal(null);
    void onEdit(edits).then((failed) => {
      if (!failed) return;
      for (const loc of new Set(edits.filter((e) => e.prop === 'style').map((e) => e.loc))) onPreviewLook?.(loc, null);
      setRefusal(plainClipRefusal(failed));
    });
  };
  const placed = blocks.map((b) => placedOf(b, stage));
  const allPlaced = onEdit && placed.every(Boolean) ? placed as Placed[] : null;
  const targets: ClipTarget[] = [];
  if (onEdit && clipLookOf && blocks.every(isPicture)) {
    for (const b of blocks) {
      const found = clipLookOf(b.loc!);
      if (found) targets.push({ loc: b.loc!, css: found.css, look: found.look });
    }
  }
  const look = targets.length === blocks.length ? clipsLook(targets, commit, onPreviewLook) : null;
  const volumeAll = Boolean(onEdit) && blocks.every((b) => b.loc && blockHasVolume(b));
  const volume = volumeAll && blocks.every((b) => linearVolumeOf(b) === linearVolumeOf(blocks[0]!)) ? linearVolumeOf(blocks[0]!) : MIXED;

  const boxEdits = (each: (p: Placed) => Partial<MgTransform>): ClipEdit[] => (allPlaced ?? []).flatMap((p) => {
    const next = compactBox({ ...p.value, ...each(p) }, p.own);
    const before = compactBox(p.value, p.own);
    return JSON.stringify(next) === JSON.stringify(before) ? [] : [{ loc: p.loc, prop: 'box', value: next }];
  });
  /* their bounds: typed, the X / Y move them all and the W / H scale them all, in
     proportion, about the bounds' top left */
  const bounds = allPlaced?.length ? (() => {
    const x0 = Math.min(...allPlaced.map((p) => p.x)), y0 = Math.min(...allPlaced.map((p) => p.y));
    return { x: x0, y: y0, w: Math.max(...allPlaced.map((p) => p.x + p.w)) - x0, h: Math.max(...allPlaced.map((p) => p.y + p.h)) - y0 };
  })() : null;
  const groupEdit = (d: Partial<GroupDrag>) => {
    const drag: GroupDrag = { kind: 'move', dx: 0, dy: 0, kx: 1, ky: 1, turn: 0, anchor: { x: 0, y: 0 }, ...d };
    commit(boxEdits((p) => {
      /* the transform counts from the box's own offset: the anchor too */
      const next = groupDragged({ ...drag, anchor: { x: drag.anchor.x - (p.own.x ?? 0), y: drag.anchor.y - (p.own.y ?? 0) } }, p.value, p.own);
      return { x: next.x, y: next.y, scaleX: next.scaleX, scaleY: next.scaleY };
    }));
  };
  const scaleBounds = (k: number) => {
    if (bounds && k > 0 && Number.isFinite(k) && k !== 1) groupEdit({ kind: 'scale', kx: k, ky: k, anchor: { x: bounds.x, y: bounds.y } });
  };
  const common = (fn: (p: Placed) => number) => {
    if (!allPlaced) return MIXED;
    const v = round1(fn(allPlaced[0]!));
    return allPlaced.every((p) => round1(fn(p)) === v) ? v : MIXED;
  };
  const alignTo = (edge: AlignEdge) => {
    if (!allPlaced) return;
    const left = Math.min(...allPlaced.map((p) => p.x));
    const top = Math.min(...allPlaced.map((p) => p.y));
    const right = Math.max(...allPlaced.map((p) => p.x + p.w));
    const bottom = Math.max(...allPlaced.map((p) => p.y + p.h));
    commit(boxEdits((p) => {
      if (edge === 'left') return clipFieldPart('x', left, p.own);
      if (edge === 'hcenter') return clipFieldPart('x', (left + right) / 2 - p.w / 2, p.own);
      if (edge === 'right') return clipFieldPart('x', right - p.w, p.own);
      if (edge === 'top') return clipFieldPart('y', top, p.own);
      if (edge === 'vcenter') return clipFieldPart('y', (top + bottom) / 2 - p.h / 2, p.own);
      return clipFieldPart('y', bottom - p.h, p.own);
    }));
  };
  /* the same gap between each and the next, the first and the last staying */
  const distribute = (axis: 'x' | 'y') => {
    if (!allPlaced || allPlaced.length < 3) return;
    const size = (p: Placed) => (axis === 'x' ? p.w : p.h);
    const sorted = [...allPlaced].sort((p, q) => p[axis] - q[axis]);
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const gap = (last[axis] + size(last) - first[axis] - sorted.reduce((s, p) => s + size(p), 0)) / (sorted.length - 1);
    const to = new Map<Placed, number>();
    let cursor = first[axis];
    for (const p of sorted) { to.set(p, cursor); cursor += size(p) + gap; }
    commit(boxEdits((p) => clipFieldPart(axis, to.get(p)!, p.own)));
  };

  return (
    <InspectorWorkspace kind="multiple">
      {refusal ? (
        <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} />
      ) : null}
      {/* the whole of a template of the library picked: the template first */}
      {templateSection?.(blocks)}
      {allPlaced ? (
        <Section id="position" title={t('inspector.position')}>
          <AlignBar t={t} onAlign={alignTo} {...(allPlaced.length >= 3 ? { onDistribute: distribute } : {})} />
          <Row>
            <NumField label={t('inspector.x')} prefix="X" value={bounds ? round1(bounds.x) : MIXED} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stage.w }}
              onCommit={(x) => { if (bounds) groupEdit({ dx: x - bounds.x }); }} />
            <NumField label={t('inspector.y')} prefix="Y" value={bounds ? round1(bounds.y) : MIXED} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stage.h }}
              onCommit={(y) => { if (bounds) groupEdit({ dy: y - bounds.y }); }} />
          </Row>
          <div className="grid grid-cols-[1fr_1fr_24px] items-center gap-1.5">
            <NumField label={t('inspector.width')} prefix="W" value={bounds ? round1(bounds.w) : MIXED} min={1} max={COORD_LIMIT} ctx={{ percent: stage.w }}
              onCommit={(w) => { if (bounds) scaleBounds(w / bounds.w); }} />
            <NumField label={t('inspector.height')} prefix="H" value={bounds ? round1(bounds.h) : MIXED} min={1} max={COORD_LIMIT} ctx={{ percent: stage.h }}
              onCommit={(h) => { if (bounds) scaleBounds(h / bounds.h); }} />
            <LockToggle t={t} locked />
          </div>
          <Row>
            <NumField label={t('inspector.rotate')} prefix={<RotateGlyph />} value={common((p) => p.value.rotate)} unit="°"
              onCommit={(_, apply) => commit(boxEdits((p) => ({ rotate: wrapDeg(apply(p.value.rotate)) })))} />
            <span />
          </Row>
        </Section>
      ) : null}
      {onEdit && blocks.every((b) => b.clipId && b.loc && parseFilmDocLoc(b.loc) != null) ? <FadeSection t={t} blocks={blocks} fades={fades} manuals={manuals} curves={curves} commit={commit} /> : null}
      {look ? (
        <>
          <AppearanceSection look={look} t={t} radius />
          <StrokeSection look={look} t={t} />
          <EffectsSection look={look} t={t} />
          <FilterSection look={look} t={t} />
          <AdjustSection look={look} t={t} />
        </>
      ) : null}
      {volumeAll ? (
        <Section id="sound" title={t('inspector.sound')}>
          <VolumeField value={volume} t={t} onCommit={(apply) => commit(volumeEdits(blocks, apply))} />
        </Section>
      ) : null}
    </InspectorWorkspace>
  );
}

/**
 * Fade in and out, in seconds: how long the clips' picture and sound take to come up from nothing at their start and
 * to go down to nothing at their end (film.html keeps them in each clip's `overrides`, see lib/clip-fade). Each fits in
 * its clip: the other fade gives way only as far as it must.
 */
function FadeSection({ t, blocks, fades, manuals, curves, commit }: {
  t: T;
  blocks: readonly TimelineBlock[];
  fades: ReadonlyMap<string, FadeMs> | undefined;
  manuals: ReadonlyMap<string, readonly [boolean, boolean]> | undefined;
  curves: ReadonlyMap<string, readonly [number, number]> | undefined;
  commit: (edits: ClipEdit[]) => void;
}) {
  const fps = useTimecodeFps();
  const prefs = useTimelinePrefs();
  /* ⇧F hides the number fields, not the ramps: the crossfades the player applies stay drawn on the timeline */
  if (!prefs.crossfadeControls) return null;
  const of = (b: TimelineBlock): FadeMs => (b.clipId ? fades?.get(b.clipId) : undefined) ?? [0, 0];
  const common = (i: 0 | 1): number | Mixed => {
    const v = round3(of(blocks[0]!)[i] / 1000);
    return blocks.every((b) => round3(of(b)[i] / 1000) === v) ? v : MIXED;
  };
  const set = (i: 0 | 1, apply: FieldApply) => commit(blocks.flatMap((b) => {
    const was = of(b);
    const len = (b.endMs - b.startMs) / 1000;
    const own = Math.max(0, Math.min(MAX_CLIP_FADE_MS / 1000, len, round3(apply(was[i] / 1000))));
    const other = Math.min(round3(was[1 - i]! / 1000), round3(len - own));
    const next: [number, number] = i === 0 ? [own, other] : [other, own];
    if (next[0] === round3(was[0] / 1000) && next[1] === round3(was[1] / 1000)) return [];
    /* the same rule the timeline's handles use: the side typed here is the author's, the other keeps its manual (or
       is the author's when it holds a fade from an older film). Zero is a hard fade, never a deleted entry. */
    const manual = manualAfter({
      id: b.clipId!, startMs: b.startMs, endMs: b.endMs, fade: was,
      manual: b.clipId ? manuals?.get(b.clipId) ?? null : null,
    }, i === 0 ? 'in' : 'out', [Math.round(next[0] * 1000), Math.round(next[1] * 1000)]);
    return [
      { loc: b.loc!, prop: 'fade', value: next },
      { loc: b.loc!, prop: 'fadeManual', value: [manual[0], manual[1]] },
    ];
  }));
  /* a ramp's two tensions, typed here exactly as the round dot sets them (lib/crossfade-view's rampCurveEdits): one
     side only, the other kept, rounded to the step's hundredths. A clip with no fade cannot take a curve at all —
     ops.mjs writes the tension beside the fade entry, so there must be one to write beside. */
  const curveOf = (b: TimelineBlock): readonly [number, number] => (b.clipId ? curves?.get(b.clipId) : undefined) ?? [0, 0];
  const commonCurve = (i: 0 | 1): number | Mixed => {
    const v = curveOf(blocks[0]!)[i];
    return blocks.every((b) => curveOf(b)[i] === v) ? v : MIXED;
  };
  const setCurve = (i: 0 | 1, apply: FieldApply) => commit(blocks.flatMap((b) => {
    if (!b.clipId || !fades?.has(b.clipId)) return [];
    const was = curveOf(b);
    const typed = Math.max(-1, Math.min(1, Math.round(apply(was[i]) * 100) / 100));
    const next: [number, number] = i === 0 ? [typed, was[1]] : [was[0], typed];
    return next[0] === was[0] && next[1] === was[1] ? [] : [{ loc: b.loc!, prop: 'fadeCurve', value: next }];
  }));
  /* an author's own fade is held to the same ten seconds as an overlap and a transition: a longer one would be a
     different edit from anything the timeline or the transition plans can make */
  const longest = Math.min(...blocks.map((b) => (b.endMs - b.startMs) / 1000), MAX_CLIP_FADE_MS / 1000);
  return (
    <Section id="fades" title={t('inspector.fades')}>
      <Row>
        <NumField label={t('inspector.fadeIn')} word value={common(0)} min={0} max={round3(longest)} step={1 / fps} unit="s"
          ctx={{ time: true, fps }} onCommit={(_, apply) => set(0, apply)} />
        <NumField label={t('inspector.fadeOut')} word value={common(1)} min={0} max={round3(longest)} step={1 / fps} unit="s"
          ctx={{ time: true, fps }} onCommit={(_, apply) => set(1, apply)} />
      </Row>
      <Row>
        <NumField label={t('inspector.fadeInTension')} word value={commonCurve(0)} min={-1} max={1} step={0.01}
          onCommit={(_, apply) => setCurve(0, apply)} />
        <NumField label={t('inspector.fadeOutTension')} word value={commonCurve(1)} min={-1} max={1} step={0.01}
          onCommit={(_, apply) => setCurve(1, apply)} />
      </Row>
    </Section>
  );
}

/** The transition picked on the timeline, for the inspector: its kind and length; a new length, or taken away. */
export type TransitionPick = {
  kind: FoundKind;
  durationMs: number;
  onDuration: (ms: number) => Promise<string | null>;
  onRemove: () => void;
};

/** A transition picked on the timeline: its length, typed, and a button that takes it away. */
function TransitionPanel({ t, pick }: { t: T; pick: TransitionPick }) {
  const fps = useTimecodeFps();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  return (
    <InspectorWorkspace kind="transition">
      {refusal ? <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} /> : null}
      <Section id="transition" title={t('inspector.transition')}>
        <Row>
          <NumField label={t('inspector.transitionLength')} word value={round3(pick.durationMs / 1000)} min={1 / fps} step={1 / fps} unit="s"
            ctx={{ time: true, fps }}
            onCommit={(n) => { void pick.onDuration(Math.round(n * 1000)).then((failed) => setRefusal(failed)); }} />
          <span />
        </Row>
        <button type="button" data-transition-remove="" onClick={pick.onRemove}
          className="mt-1 flex h-7 w-full items-center justify-center gap-1.5 rounded-[6px] border text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border)' }}>
          <X size={12} aria-hidden />
          {t('inspector.transitionRemove')}
        </button>
      </Section>
    </InspectorWorkspace>
  );
}

/**
 * A clip's `box` (film.html only — a code-shaped clip has no such section), its picture's own size `own` known.
 *
 * The fields: X / Y, W / H in stage px, the angle, and the align row. W and H keep the picture's
 * proportions while locked (typing one sets the other, and the box is written with its width alone); unlocked, a
 * video or still gets a box of its own proportions (its CSS fits or crops the picture in it). A page always shows
 * whole, so its box keeps its proportions.
 *
 * Each of the five rows ends in a keyframe diamond (`KeyframeDiamond`): with a channel under it, a typed number writes
 * the keyframe at the playhead (or makes one there) instead of the static box, and the value shown is the animated one.
 * A double-click puts the row back to its untouched value. W and H are one `scale` channel (the box scales both ways),
 * converted with the same numbers the static fields use — the keyframe layer keeps no coordinates of its own.
 */
function ClipPositionSection({
  t, loc, page, own, placed, value, geometry, onCommit, onPreview, keyframes, lengthSecs,
}: {
  t: T;
  loc: string;
  page: boolean;
  own: MgBox;
  /** A box is written (else the clip is where it lands by default, and there is nothing to reset). */
  placed: boolean;
  value: MgTransform;
  geometry: StageGeometry;
  onCommit: (edits: ClipEdit[]) => void;
  /** The picture follows a dragged number; letting go / Enter writes (the same feel as a layer's fields). */
  onPreview?: (patch: Partial<MgTransform> | null) => void;
  /** The film's channels, when the panel has them: the five rows each get a keyframe diamond. */
  keyframes?: ParamKeyframeHost;
  /** The clip's length, in seconds: a keyframe lands inside it. */
  lengthSecs?: number;
}) {
  const [locked, setLocked] = React.useState(true);
  const lockedNow = page || locked;
  const patch = (part: Partial<MgTransform>) => {
    onCommit([{ loc, prop: 'box', value: compactBox({ ...value, ...part }, own) }]);
  };
  /* the fields show where the clip is now (it follows a drag on the stage); a typed number is worked out from the
     picture's own size and the written box, never from the drawn place, which already shows this very edit */
  const box = geometry.box ?? own;
  const bind = (part: (n: number) => Partial<MgTransform>) => ({
    onCommit: (n: number) => patch(part(n)),
    ...(onPreview ? { onPreview: (n: number) => onPreview(part(n)), onRevert: () => onPreview(null) } : {}),
  });
  const xPart = (x: number) => clipFieldPart('x', x, box);
  const yPart = (y: number) => clipFieldPart('y', y, box);
  /* reset: a page with a size of its own (a sticker, a line of words) back in the middle at that size, unturned (no
     box at all would lay it over the whole picture); anything else where it lands by default */
  const home = page && (own.w !== geometry.stage.w || own.h !== geometry.stage.h)
    ? { x: Math.round((geometry.stage.w - own.w) / 2), y: Math.round((geometry.stage.h - own.h) / 2) } : null;
  const sizePart = (field: 'w' | 'h', n: number): Partial<MgTransform> => {
    if (lockedNow) return clipFieldPart(field, n, box);
    return field === 'w' ? { scaleX: n / (box.w || 1) } : { scaleY: n / (box.h || 1) };
  };
  const { w: stageW, h: stageH } = geometry.stage;
  const alignTo = (edge: AlignEdge) => {
    const { w, h } = clipFields(value, box);
    const part: Partial<MgTransform> = {};
    if (edge === 'left') Object.assign(part, xPart(0));
    if (edge === 'hcenter') Object.assign(part, xPart((stageW - w) / 2));
    if (edge === 'right') Object.assign(part, xPart(stageW - w));
    if (edge === 'top') Object.assign(part, yPart(0));
    if (edge === 'vcenter') Object.assign(part, yPart((stageH - h) / 2));
    if (edge === 'bottom') Object.assign(part, yPart(stageH - h));
    if ((part.x ?? value.x) === value.x && (part.y ?? value.y) === value.y) return;
    patch(part);
  };
  /* ── keyframes: the playhead on the clip's own clock, and the channels the five rows write ── */
  const clip = keyframes?.clipOf(loc) ?? null;
  const channels = clip && keyframes ? motionChannels(clip, keyframes.keyframes) : [];
  const playhead = clip && keyframes ? channelSecondsOf(clip, 'clip', keyframes.filmSeconds) : 0;
  const at = Math.max(0, Math.min(playhead, lengthSecs ?? playhead));
  const channelOf = (key: string) => channels.find((channel) => channel.key === key) ?? null;
  /** What the channel drives at the playhead, or `rest` when it is off or absent. */
  const driven = (channel: KeyframeChannel | null, rest: number) =>
    channel && channel.enabled !== false && clip ? channelValueAt(channel, at, clip) : rest;
  /** A typed number on a keyed row: the point at the playhead (made there if it is elsewhere). */
  const writePoint = (channel: KeyframeChannel, next: number) => {
    if (!keyframes) return;
    const points = [...channel.points].filter((point) => Math.abs(point.at - at) > 0.001);
    points.push({ at, value: next });
    points.sort((a, b) => a.at - b.at);
    keyframes.commit(loc, { ...channel, points });
    setKeyframeSelection({ loc, clipId: channel.clipId, key: channel.key, at });
  };
  const xChannel = channelOf('translate.x');
  const yChannel = channelOf('translate.y');
  const scaleChannel = channelOf('scale');
  const rotateChannel = channelOf('rotate');
  const x = geometry.x + driven(xChannel, 0);
  const y = geometry.y + driven(yChannel, 0);
  const scale = driven(scaleChannel, 1);
  const writeX = (n: number) => (xChannel ? writePoint(xChannel, n - geometry.x) : patch(xPart(n)));
  const writeY = (n: number) => (yChannel ? writePoint(yChannel, n - geometry.y) : patch(yPart(n)));
  const writeW = (n: number) => (scaleChannel ? writePoint(scaleChannel, n / (geometry.w || 1)) : patch(sizePart('w', n)));
  const writeH = (n: number) => (scaleChannel ? writePoint(scaleChannel, n / (geometry.h || 1)) : patch(sizePart('h', n)));
  const writeRotate = (n: number) => (rotateChannel ? writePoint(rotateChannel, n - value.rotate) : patch({ rotate: wrapDeg(n) }));
  /** A keyframe row: the field, then the diamond (and the lock beside W when the box has one). */
  const diamond = (key: string, rest: number, label: string, min: number, max: number, unit: string) => {
    if (!keyframes || !clip) return null;
    const channel = channelOf(key);
    return (
      <KeyframeDiamond
        channel={channel}
        empty={{ clipId: clip.id ?? '', kind: 'transform', key, label, min, max, unit, clock: 'clip', points: [] }}
        value={driven(channel, rest)}
        at={at}
        commit={(next) => keyframes.commit(loc, next)}
        onSelect={(pointAt) => setKeyframeSelection({
          loc, clipId: clip.id ?? '', key, ...(pointAt != null ? { at: pointAt } : {}),
        })}
        onSeek={(channelAt) => keyframes.seek?.(filmSecondsOf(clip, 'clip', channelAt))}
        {...(channel ? {
          onToggle: () => keyframes.commit(loc, { ...channel, enabled: channel.enabled === false }),
          onClear: () => keyframes.commit(loc, { ...channel, points: [] }),
        } : {})}
      />
    );
  };
  const row = (field: React.ReactNode, key: string, rest: number, label: string, min: number, max: number, unit: string) => (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{field}</div>
      {diamond(key, rest, label, min, max, unit)}
    </div>
  );
  return (
    <Section
      id="position"
      title={t('inspector.position')}
      aside={placed ? (
        <SectionAction label={t('inspector.resetTransform')} onClick={() => onCommit([{ loc, prop: 'box', value: home }])}>
          <RotateCcw size={11} />
        </SectionAction>
      ) : null}
    >
      <AlignBar t={t} onAlign={alignTo} />
      {row(
        <NumField label={t('inspector.x')} prefix="X" value={x} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stageW }}
          {...(xChannel ? { onCommit: writeX, onReset: () => writeX(0) } : {
            ...bind(xPart), onReset: () => writeX(0),
          })} />,
        'translate.x', 0, 'translate x', -10_000, 10_000, 'px',
      )}
      {row(
        <NumField label={t('inspector.y')} prefix="Y" value={y} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stageH }}
          {...(yChannel ? { onCommit: writeY, onReset: () => writeY(0) } : {
            ...bind(yPart), onReset: () => writeY(0),
          })} />,
        'translate.y', 0, 'translate y', -10_000, 10_000, 'px',
      )}
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <NumField label={t('inspector.width')} prefix="W" value={geometry.w * scale} min={1} max={COORD_LIMIT} ctx={{ percent: stageW }}
            {...(scaleChannel ? { onCommit: writeW, onReset: () => writePoint(scaleChannel, 1) } : {
              ...bind((w) => sizePart('w', w)), onReset: () => writeW(own.w),
            })} />
        </div>
        <LockToggle t={t} locked={lockedNow} {...(page ? {} : { onChange: setLocked })} />
        {diamond('scale', 1, 'scale', 0, 10, '')}
      </div>
      {row(
        <NumField label={t('inspector.height')} prefix="H" value={geometry.h * scale} min={1} max={COORD_LIMIT} ctx={{ percent: stageH }}
          {...(scaleChannel ? { onCommit: writeH, onReset: () => writePoint(scaleChannel, 1) } : {
            ...bind((h) => sizePart('h', h)), onReset: () => writeH(own.h),
          })} />,
        'scale', 1, 'scale', 0, 10, '',
      )}
      {row(
        <NumField label={t('inspector.rotate')} prefix={<RotateGlyph />} value={value.rotate + driven(rotateChannel, 0)} unit="°"
          {...(rotateChannel ? { onCommit: writeRotate, onReset: () => writePoint(rotateChannel, 0) } : {
            ...bind((rotate) => ({ rotate: wrapDeg(rotate) })), onReset: () => writeRotate(0),
          })} />,
        'rotate', 0, 'rotate', -3600, 3600, 'deg',
      )}
    </Section>
  );
}
