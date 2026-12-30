/**
 * What floats by a node while it is the one selected: over it, what can be done with what it shows (onto the
 * timeline, into the Assets, saved, seen whole); under it, a node that makes something has its panel (what goes into
 * it, numbered in its wires' order; its words; with which model; its shape, length and how pictures are used; Make),
 * and a cut its own (onto the timeline). Floating, they keep their size however far the board is zoomed.
 */
import React from 'react';
import { NodeToolbar, Position, useStore } from '@xyflow/react';
import {
  AlignLeft, ArrowUp, AudioLines, Brush, Palette, UserRound, Eraser, Film, Grid2x2, LayoutDashboard, Orbit, Check, ChevronDown, Clapperboard, CopyPlus, Download, FolderSearch, Group, Images, LayoutGrid, Loader2, Maximize2, Mic, Minimize2, Music, Plus, Search, Sparkles, Square, Trash2, Ungroup, Video, Wand2, X,
} from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { BLOOD_QUALITIES, BLOOD_SIZE, GIF_FRAMES, GIF_FRAME_MS, IMAGE_RATIOS, MAKE_COUNTS, MAKE_MEDIA, MESH_FACES, MESH_TEXTURES, SEED_KINDS, TOOL_TAKES, VIDEO_MODES, VIDEO_RATIOS, bloodFilmOf, bloodParamsOf, bloodQualityOf, frameRatio, lengthOf, lengthRange, meshFacesOf, meshTextureOf, modeOf, modesFor, ratioOf, type ToolOptions, type VideoMode } from '@/lib/canvas';
import { PRESETS, PRESET_GROUPS, presetOf, type CanvasPreset } from '@/lib/canvas-presets';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { studioHost } from '@/lib/host';
import { Popover } from '../Popover';
import { Tooltip } from '../Tooltip';
import { modelTime, timeLabel, useBoard, type Choice, type MakeData, type ToolData } from './board';
import { splitGrid } from './pixels';
import { ProviderMark } from '../settings/ProviderMark';
import { CompareSlider } from '../ai/CompareSlider';
import { api, type BloodFilm, type BloodFilmParam } from '@/api';
import { filmName, filmParamHint } from '@/lib/blood-names';
import { useDraft } from './words';
import { useLibraryVoices, voiceLook } from '@/lib/library-voices';
import { VoiceId, VoicePicker, defaultVoice, serviceOf, voicesOf } from './voices';
import { SeedAudioPanel, type SeedAudioMade } from '../library/seed-audio/SeedAudioPanel';
import { PromptOptimizeButton } from '../PromptOptimizeButton';
import { ReversePromptButton, useReversePrompt } from '../ReversePromptButton';
import { promptMediaForMake } from '@/lib/prompt-kind';
import { imageInputPaths, pickImageRef } from '@/lib/prompt-assist';
import { WRITING_ATTACHMENT_ACCEPT, WRITING_ATTACHMENT_LIMIT, writingAttachmentKind } from '../../../../../src/canvas-attachments.mjs';

const MOD = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+';
/** the lengths offered for each kind, in seconds */
const MAKE_LENGTHS: Partial<Record<MakeData['make'], number[]>> = { video: [5, 10, 15], sfx: [1, 2, 3, 5, 10], music: [15, 30, 60, 120] };
const CARD = 'cv-pop rounded-[16px] bg-[var(--cv-float)] shadow-[var(--cv-float-shadow)]';
const CHIP = 'flex h-6 items-center gap-1 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink-2)] transition hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)]';
/** a choice in a settings popover: a soft cell, the one in use lit with a hairline round it */
const OPTION = 'rounded-[8px] text-[12px] transition';
const OPTION_ON = 'bg-[var(--cv-float-hover)] text-[var(--cv-ink)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--cv-ink)_28%,transparent)]';
const OPTION_OFF = 'bg-[var(--cv-chip)] text-[var(--cv-ink-2)] hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)]';
const OPTION_TITLE = 'mb-1.5 text-[12px] text-[var(--cv-ink-3)]';
const PICK = 'flex h-8 min-w-0 items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--cv-ink)] transition hover:bg-[var(--cv-float-hover)]';
/** the panel under a selected node: wider and rounder than the menus, a hairline round it */
const PANEL = 'cv-pop relative rounded-[16px] border-[0.5px] !border-[var(--cv-float-line)] bg-[var(--cv-float)] shadow-[var(--cv-float-shadow)]';
const PROMPT = 'mt-2.5 block max-h-[42vh] w-full resize-none bg-transparent px-1 text-[13px] leading-relaxed text-[var(--cv-ink)] outline-none placeholder:text-[var(--cv-ink-3)]';
const COMPOSER_FOOTER = 'mt-1 flex min-w-0 items-center gap-0.5';
const SEND = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-[16px] bg-[var(--cv-invert)] text-[var(--cv-on-invert)] transition hover:opacity-90 disabled:bg-[var(--cv-chip)] disabled:text-[var(--cv-ink-3)]';

function Composer({ id, shown, expanded = false, setExpanded, expandable = true, children }: {
  id: string; shown: boolean; expanded?: boolean; setExpanded?: (expanded: boolean) => void; expandable?: boolean; children: React.ReactNode;
}) {
  const t = useT();
  const board = useBoard();
  const label = t(expanded ? 'canvas.panel.collapse' : 'canvas.panel.expand');
  return (
    <NodeToolbar nodeId={id} isVisible={shown} position={Position.Bottom} offset={14}>
      <div data-canvas-composer="" className={`nodrag nopan nowheel w-[min(660px,86vw)] px-3 pb-2 pt-3 ${PANEL}`} onKeyDown={(event) => event.stopPropagation()}>
        {expandable ? (
          <Tooltip label={label}>
            <button type="button" aria-label={label} aria-expanded={expanded} onClick={() => {
              setExpanded?.(!expanded);
              if (!expanded) board.showComposer?.(id);
            }} className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--cv-ink-2)] transition hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)]">
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </Tooltip>
        ) : null}
        {children}
      </div>
    </NodeToolbar>
  );
}

/** A shape as a little frame of it (16:9 wide, 9:16 tall). */
function RatioIcon({ ratio, size = 16 }: { ratio: string; size?: number }) {
  const [w, h] = ratio.split(':').map(Number) as [number, number];
  const scale = size / Math.max(w, h);
  return (
    <span className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <span className="block rounded-[6px] border-[1.5px] border-current" style={{ width: Math.max(5, w * scale), height: Math.max(5, h * scale) }} />
    </span>
  );
}

export function SelectionToolbar({ ids, onGroup, onUngroup, onDuplicate, onRemove }: {
  ids: string[];
  onGroup?: () => void;
  onUngroup?: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const top = useStore((state) => {
    if (state.userSelectionActive) return null;
    const y = Math.min(...ids.map((id) => state.nodeLookup.get(id)?.internals.positionAbsolute.y ?? Infinity));
    return y * state.transform[2] + state.transform[1];
  });
  if (top === null) return null;
  const action = 'flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--cv-ink)] hover:bg-[var(--cv-float-hover)]';
  return (
    <NodeToolbar nodeId={ids} isVisible position={Position.Top} offset={Math.min(32, top - 48)} style={{ zIndex: 4 }}>
      <div data-canvas-selection-toolbar="" role="group" className={`nodrag nopan flex w-max items-center gap-0.5 p-1 ${CARD}`}>
        {onGroup ? <button type="button" className={action} onClick={onGroup}><Group size={15} />{t('canvas.groupThem')}</button> : null}
        {onUngroup ? <button type="button" className={action} onClick={onUngroup}><Ungroup size={15} />{t('canvas.ungroup')}</button> : null}
        <Tooltip label={t('canvas.duplicate')}>
          <button type="button" aria-label={t('canvas.duplicate')} className={action} onClick={onDuplicate}><CopyPlus size={15} /></button>
        </Tooltip>
        <Tooltip label={t('canvas.remove')}>
          <button type="button" aria-label={t('canvas.remove')} className={action} onClick={onRemove}><Trash2 size={15} /></button>
        </Tooltip>
      </div>
    </NodeToolbar>
  );
}

/** 画布图片节点顶部的「反推提示词」：看图反推结果放进小卡片，可复制，或一键生成填好提示词并连好参考图的生图节点。 */
function ReverseImageAction({ id, file, projectId }: { id: string; file: WorkspaceResource; projectId?: string }) {
  const t = useT();
  const board = useBoard();
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const reverse = useReversePrompt();
  const btn = 'nodrag flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--cv-ink)] transition hover:bg-[var(--cv-float-hover)]';
  const copy = () => {
    void navigator.clipboard.writeText(reverse.result).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => { /* 剪贴板不可用时结果仍在卡片里可手选 */ });
  };
  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) setCopied(false); }} placement="bottom" align="start"
      trigger={
        <button type="button" data-reverse-trigger="" className={btn} disabled={reverse.busy}
          title={t('canvas.actions.reversePromptHint')}
          onClick={() => { const next = !open; setOpen(next); if (next && !reverse.result && !reverse.busy) void reverse.run(file.path, projectId); }}>
          {reverse.busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}{t('canvas.actions.reversePrompt')}
        </button>
      }>
      <div data-reverse-card="" className={`w-[320px] p-3 ${CARD}`} onKeyDown={(e) => e.stopPropagation()}>
        <div className="text-[12px] font-medium text-[var(--cv-ink)]">{t('promptOptimizer.result')}</div>
        {reverse.busy ? (
          <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-[var(--cv-ink-2)]">
            <span className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('promptOptimizer.running')}</span>
            <button type="button" data-reverse-cancel="" onClick={() => reverse.cancel()} className={CHIP}>{t('canvas.actions.cancel')}</button>
          </div>
        ) : reverse.problem ? (
          <div className="mt-2 space-y-2">
            <p data-reverse-problem="" title={reverse.problemDetail || undefined} className="text-[12px] leading-relaxed text-red-400">{reverse.problem}</p>
            <button type="button" data-reverse-retry="" onClick={() => void reverse.run(file.path, projectId)} className={CHIP}>{t('canvas.actions.reverseRetry')}</button>
          </div>
        ) : reverse.result ? (
          <>
            <div data-reverse-result="" className="mt-1.5 max-h-[160px] overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--cv-ink)]">{reverse.result}</div>
            {reverse.via ? <div className="mt-1 truncate text-[11px] text-[var(--cv-ink-3)]">{reverse.via}</div> : null}
            <div className="mt-2.5 flex items-center justify-end gap-1.5">
              <button type="button" data-reverse-rerun="" onClick={() => void reverse.run(file.path, projectId)} className={CHIP}>{t('canvas.actions.reverseRetry')}</button>
              <button type="button" onClick={copy} className={CHIP}>{copied ? t('promptOptimizer.copied') : t('promptOptimizer.copy')}</button>
              <button type="button" data-reverse-to-make="" onClick={() => { board.spawn(id, 'image', { prompt: reverse.result }); setOpen(false); }}
                className="flex h-6 items-center gap-1 rounded-[8px] bg-[var(--cv-ink)] px-2.5 text-[12px] text-[var(--cv-float)] transition hover:opacity-90">
                <Sparkles size={12} />{t('canvas.actions.reverseToMake')}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </Popover>
  );
}

/** What can be done with what a node shows: onto the timeline, shown in the Assets, saved, seen whole. */
export function ActionBar({ id, file }: { id: string; file: WorkspaceResource | null }) {
  const t = useT();
  const board = useBoard();
  const [grid, setGrid] = React.useState(false);
  /* how soft a cut edge is, as a share of the picture's width: 0 is a hard edge (D-13) */
  const [edge, setEdge] = React.useState(false);
  const [feather, setFeather] = React.useState(() => {
    const held = localStorage.getItem('openfilm.canvas.cutoutFeather');
    if (held === null) return 0.02;
    const value = Number(held);
    return Number.isFinite(value) ? Math.min(0.1, Math.max(0, value)) : 0.02;
  });
  const cutWith = (soft: number) => {
    setFeather(soft);
    localStorage.setItem('openfilm.canvas.cutoutFeather', String(soft));
    setEdge(false);
    if (file) board.cutout(id, file.path, soft);
  };
  if (board.readOnly || !file || board.single !== id) return null;
  const btn = 'nodrag flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--cv-ink)] transition hover:bg-[var(--cv-float-hover)]';
  const icon = 'nodrag flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--cv-ink)] transition hover:bg-[var(--cv-float-hover)]';
  const base = file.name.replace(/\.[^.]+$/, '');
  const fail = (e: unknown) => console.warn(e);
  const video = file.kind === 'video';
  const actions = (
      <div className={`nopan flex w-max items-center gap-0.5 p-1 ${CARD} ${video ? 'cursor-grab active:cursor-grabbing' : 'nodrag'}`}>
        {file.kind === 'image' ? (
          <>
            <button type="button" className={btn} onClick={() => board.spawn(id, 'image', { preset: 'cameras9', opts: { ratio: '1:1' } })}><Orbit size={14} />{t('canvas.actions.angles')}</button>
            <ReverseImageAction id={id} file={file} projectId={board.projectId} />
            <Popover open={grid} onOpenChange={setGrid} placement="bottom" align="start"
              trigger={<button type="button" className={btn} onClick={() => setGrid((v) => !v)}><Grid2x2 size={14} />{t('canvas.actions.split')}<ChevronDown size={12} /></button>}>
              <div className={`w-[160px] p-1 ${CARD}`}>
                {[2, 3].map((n) => (
                  <button key={n} type="button" className={`${btn} w-full`} onClick={() => { setGrid(false); void splitGrid(board.sources.file(file), n, base).then((files) => board.bring(id, files), fail); }}>
                    {t('canvas.actions.splitInto').replace(/\{n\}/g, String(n))}
                  </button>
                ))}
              </div>
            </Popover>
            <button type="button" className={btn} onClick={() => board.redraw(id, file.path)}><Brush size={14} />{t('canvas.actions.redraw')}</button>
            <Popover open={edge} onOpenChange={setEdge} placement="bottom" align="start"
              trigger={<button type="button" className={btn} onClick={() => setEdge((v) => !v)}><Eraser size={14} />{t('canvas.actions.cutout')}<ChevronDown size={12} /></button>}>
              <div className={`w-[168px] p-1 ${CARD}`}>
                <div className="px-2 py-1 text-[11px] text-[var(--cv-ink)] opacity-60">{t('canvas.actions.feather')}</div>
                {([[0, t('canvas.actions.featherNone')], [0.005, t('canvas.actions.featherFine')], [0.02, t('canvas.actions.featherSoft')], [0.05, t('canvas.actions.featherVerySoft')]] as const).map(([soft, name]) => (
                  <button key={name} type="button" className={`${btn} w-full justify-between`} onClick={() => cutWith(soft)}>
                    <span>{name}</span>
                    {Math.abs(feather - soft) < 1e-6 ? <Check size={13} /> : null}
                  </button>
                ))}
              </div>
            </Popover>
          </>
        ) : null}
        {file.kind !== 'other' ? <button type="button" className={btn} onClick={() => board.addToFilm(file)}><Clapperboard size={14} />{t('canvas.addToFilm')}</button> : null}
        <span className="mx-0.5 h-4 w-px bg-[var(--cv-float-line)]" />
        {board.reveal ? (
          <Tooltip label={t('canvas.actions.reveal')}>
            <button type="button" aria-label={t('canvas.actions.reveal')} className={icon} onClick={() => board.reveal!(file.path)}><FolderSearch size={15} /></button>
          </Tooltip>
        ) : null}
        <Tooltip label={t('canvas.actions.download')}>
          <a href={board.sources.file(file)} download={file.name} aria-label={t('canvas.actions.download')} className={icon}><Download size={15} /></a>
        </Tooltip>
        <Tooltip label={t('canvas.actions.view')}>
          <button type="button" aria-label={t('canvas.actions.view')} className={icon} onClick={() => board.view(file.path)}><Maximize2 size={15} /></button>
        </Tooltip>
      </div>
  );
  return video ? <VideoActionBar>{actions}</VideoActionBar> : (
    <NodeToolbar nodeId={id} isVisible position={Position.Top} offset={36}>{actions}</NodeToolbar>
  );
}

/** Keep the video tools inside the draggable node while matching the other floating tools' screen size. */
function VideoActionBar({ children }: { children: React.ReactNode }) {
  const zoom = useStore((state) => state.transform[2]);
  return (
    <div data-canvas-node-header="" data-canvas-video-controls="" data-canvas-video-toolbar="" className="absolute bottom-full left-1/2 z-20 origin-bottom -translate-x-1/2"
      style={{ scale: 1 / zoom, marginBottom: Math.max(36, 30 * zoom) / zoom }}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => { if ((event.target as Element).closest('button, a')) event.stopPropagation(); }}>
      {children}
    </div>
  );
}

/** A list in a popover: rows with an icon, a name and a word under it, the one in use checked. */
function Listing<T>({ rows, picked, onPick, empty }: {
  rows: Array<{ key: string; value: T; label: string; note?: string; icon?: React.ReactNode }>; picked?: string; onPick: (value: T) => void; empty?: string;
}) {
  return (
    <div className={`max-h-[320px] w-[280px] overflow-y-auto p-1 ${CARD}`}>
      {rows.length ? rows.map((row) => (
        <button key={row.key} type="button" onClick={() => onPick(row.value)}
          className="flex w-full min-w-0 items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-[var(--cv-ink)] hover:bg-[var(--cv-float-hover)]">
          {row.icon ? <span className="shrink-0 text-[var(--cv-label)]">{row.icon}</span> : null}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{row.label}</span>
            {row.note ? <span className="block truncate text-[12px] text-[var(--cv-label)]">{row.note}</span> : null}
          </span>
          {picked === row.key ? <Check size={14} className="shrink-0 text-[var(--cv-label)]" /> : null}
        </button>
      )) : <div className="px-2 py-2 text-[13px] text-[var(--cv-label)]">{empty}</div>}
    </div>
  );
}

/** A small picture of a file, for lists and the inputs row. */
function useThumb() {
  const board = useBoard();
  return (file: WorkspaceResource | null | undefined) => (!file ? undefined
    : file.kind === 'image' ? board.sources.file(file) : file.kind === 'video' ? board.sources.poster?.(file) : file.kind === 'mg' ? board.sources.pagePoster?.(file) : undefined);
}

/** A titled slider of a node's settings (a clip's length, a GIF's frames), what it is set to at its right. */
function Slider({ label, value, min, max, step, shown, hint, mark, onChange }: {
  label: string; value: number; min: number; max: number; step: number; shown: string; hint?: string;
  /** 轨道上的一个基准刻度（如「标准 1.0×」），让人一眼知道该往哪边调 @param at 刻度对应的值 */
  mark?: { at: number; label: string }; onChange: (n: number) => void;
}) {
  const pct = mark ? Math.max(0, Math.min(100, ((mark.at - min) / (max - min)) * 100)) : 0;
  return (
    <div>
      <div className={`flex items-center justify-between ${OPTION_TITLE}`}><span>{label}</span><span className="tabular-nums text-[var(--cv-ink-2)]">{shown}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))}
        className="nodrag h-1 w-full cursor-pointer accent-[var(--cv-ink)]" />
      {mark ? (
        <div className="relative h-3">
          <span className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap text-[10px] leading-none text-[var(--cv-label)]"
            style={{ left: `${pct}%` }}>{mark.label}</span>
        </div>
      ) : null}
      {hint ? <p className="mt-1 text-[11px] leading-snug text-[var(--cv-ink-2)]">{hint}</p> : null}
    </div>
  );
}

/** A titled row of choices, the one in use lit (a node's spec: its quality, size, background, length, count). */
function Choices({ title, items, columns }: { title: string; columns: number; items: Array<{ key: string; label: string; on: boolean; pick: () => void }> }) {
  return (
    <div>
      <div className={OPTION_TITLE}>{title}</div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {items.map((item) => (
          <button key={item.key} type="button" onClick={item.pick}
            className={`h-8 truncate px-2 ${OPTION} ${item.on ? OPTION_ON : OPTION_OFF}`}>
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Which model a node makes with: as Settings say, or one of every service's, the person's own first; a service not
 * connected yet is there too, a click away from connecting it.
 */
function ModelPicker({ choices, picked, fallback, onPick, onConnect }: {
  choices: Choice[]; picked: Choice | null; fallback: Choice | null; onPick: (choice: Choice | null) => void; onConnect: () => void;
}) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const q = query.trim().toLowerCase();
  const shown = q ? choices.filter((c) => `${c.name} ${c.provider}`.toLowerCase().includes(q)) : choices;
  const row = (c: Choice) => {
    const on = picked?.via === c.via && picked?.model === c.model;
    /* how long it takes, as this person's runs with it took */
    const took = modelTime(c.via, c.model);
    return (
      <button key={`${c.via}|${c.model ?? ''}`} type="button" onClick={() => (c.connected ? onPick(c) : onConnect())}
        className={`flex w-full min-w-0 items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-[var(--cv-float-hover)] ${on ? 'bg-[var(--cv-float-hover)]' : ''} ${c.connected ? 'text-[var(--cv-ink)]' : 'text-[var(--cv-ink-3)]'}`}>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] bg-[var(--cv-chip)]"><ProviderMark id={c.via} size={13} /></span>
        <span className="min-w-0 flex-1 truncate leading-5">{c.name}</span>
        {took !== null ? <span className="shrink-0 rounded-[6px] bg-[var(--cv-chip)] px-1.5 text-[11px] leading-[18px] text-[var(--cv-ink-2)]" title={t('canvas.panel.models.took')}>{timeLabel(took)}</span> : null}
        {on ? <Check size={14} className="shrink-0 text-[var(--cv-label)]" />
          : !c.connected ? <span className="shrink-0 rounded-[6px] border !border-[var(--cv-float-line)] px-1.5 text-[11px] leading-[18px] text-[var(--cv-label)]">{t('canvas.panel.models.connect')}</span> : null}
      </button>
    );
  };
  const mine = shown.filter((c) => c.connected);
  const others = shown.filter((c) => !c.connected);
  return (
    <div className={`flex max-h-[420px] w-[320px] flex-col ${CARD}`}>
      <label className="flex shrink-0 items-center gap-2 border-b !border-[var(--cv-float-line)] px-3 py-2 text-[var(--cv-label)]">
        <Search size={14} />
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('canvas.panel.models.search')}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--cv-ink)] outline-none placeholder:text-[var(--cv-label)]" />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {!q ? (
          <button type="button" onClick={() => onPick(null)}
            className="flex w-full min-w-0 items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-[var(--cv-ink)] hover:bg-[var(--cv-float-hover)]">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{t('canvas.panel.followSettings')}</span>
              {fallback ? <span className="block truncate text-[12px] text-[var(--cv-label)]">{fallback.name} · {fallback.provider}</span> : null}
            </span>
            {!picked ? <Check size={14} className="shrink-0 text-[var(--cv-label)]" /> : null}
          </button>
        ) : null}
        {mine.length ? <div className="px-2 pb-1 pt-2.5 text-[11px] font-medium text-[var(--cv-label)]">{t('canvas.panel.models.mine')}</div> : null}
        {mine.map(row)}
        {others.length ? <div className="px-2 pb-1 pt-2.5 text-[11px] font-medium text-[var(--cv-label)]">{t('canvas.panel.models.others')}</div> : null}
        {others.map(row)}
        {!shown.length ? <div className="px-2 py-2 text-[13px] text-[var(--cv-label)]">{t('canvas.panel.models.none')}</div> : null}
      </div>
    </div>
  );
}

/**
 * A node that makes something: Seed Audio's own workbench, or (every other kind) the panel under it while it is the
 * one selected.
 */
/** A setting of a job node, laid in one row: the one in use lit with a hairline round it. */
function Chip({ label, on, onClick, disabled }: { label: string; on: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={on}
      className={`flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2.5 text-[13px] transition ${on ? 'bg-[var(--cv-float-hover)] text-[var(--cv-ink)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--cv-ink)_28%,transparent)]' : 'bg-[var(--cv-chip)] text-[var(--cv-ink-2)] hover:bg-[var(--cv-float-hover)] hover:text-[var(--cv-ink)]'} disabled:opacity-40`}>
      {label}
    </button>
  );
}

/**
 * A film node's panel: which precompiled film (its exe's name, as the runtime ships it), how hard it is traced, and the
 * parameters that film declares (`--params`, sent as `--set NAME=VALUE`) — nothing is wired in, since a film carries its
 * own scene. Run traces and encodes it into the project's assets, where the card and the timeline pick it up.
 */
/** 上游随包只有两片，上游没给展示名：下拉里用别名，认不出的片仍显示 slug；参数说明同理（共享 lib/blood-names）。 */
function BloodPanel({ id, data }: { id: string; data: ToolData }) {
  const t = useT();
  const board = useBoard();
  const shown = board.single === id && !board.readOnly;
  const run = board.run(id);
  const error = board.error(id);
  const [films, setFilms] = React.useState<BloodFilm[] | null>(null);
  const [params, setParams] = React.useState<BloodFilmParam[] | null>(null);
  const film = bloodFilmOf(data.toolOpts);
  const quality = bloodQualityOf(data.toolOpts);
  const shape = BLOOD_SIZE[quality];
  const setOpts = (patch: Partial<ToolOptions>) => { board.willChange(); board.setData(id, { toolOpts: { ...data.toolOpts, ...patch } }); };
  React.useEffect(() => {
    let alive = true;
    void api.bloodshotFilms().then((found) => { if (alive) setFilms(found.films); }, () => { if (alive) setFilms([]); });
    return () => { alive = false; };
  }, []);
  /* 只问装着的片：节点里记着的旧模板在没有运行时的机器上是个不存在的 id，问下去只会是一条 404
     （与检查器 GeneratorSection 同一判据，B3） */
  React.useEffect(() => {
    let alive = true;
    setParams(null);
    if (!(films ?? []).some((one) => one.id === film)) {
      setParams([]);
      return () => { alive = false; };
    }
    void api.bloodshotParams(film).then((found) => { if (alive) setParams(found.params); }, () => { if (alive) setParams([]); });
    return () => { alive = false; };
  }, [film, films]);
  /* what the film says unless this node was told otherwise */
  const valueOf = (p: BloodFilmParam) => bloodParamsOf(data.toolOpts)[p.name] ?? (Number.isFinite(p.default) ? p.default : p.value);
  const shownOf = (p: BloodFilmParam) => (p.unit === 'ms' ? `${Math.round(valueOf(p))} ms` : String(Number(valueOf(p).toFixed(3))));
  const list = films?.length ? films : [{ id: film, name: film, bytes: 0 }];
  /* 没找到运行时（新机器只装了包、库根没扫过）：让用户直接指一个目录，写进 prefs，再问一次引擎有哪些片 */
  const [picking, setPicking] = React.useState(false);
  const pickRuntime = async () => {
    const path = await api.pickFolder(t('canvas.tool.bloodPickTitle')).catch(() => null);
    if (!path) return;
    setPicking(true);
    try {
      await api.setPrefs({ bloodshotDir: path });
      const found = await api.bloodshotFilms();
      setFilms(found.films);
    } catch {
      setFilms([]);
    } finally {
      setPicking(false);
    }
  };
  return (
    <Composer id={id} shown={shown} expandable={false}>
      {/* 右上展开按钮已隐藏：本面板没有可展开的内容 */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <label className="nodrag flex h-7 shrink-0 items-center gap-1 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink-2)]">
          {t('canvas.tool.bloodFilm')}
          <select
            value={film}
            disabled={films?.length === 0}
            onChange={(event) => setOpts({ film: event.target.value, params: undefined })}
            className="nodrag h-5 max-w-[160px] bg-transparent text-[12px] text-[var(--cv-ink)] outline-none [&>option]:bg-[var(--cv-float)]">
            {list.map((one) => <option key={one.id} value={one.id}>{filmName(t, one.id)}</option>)}
          </select>
        </label>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--cv-line)]" />
        {BLOOD_QUALITIES.map((q) => (
          <Chip key={q} label={t(`canvas.tool.bloodQuality.${q}`)} on={quality === q} onClick={() => setOpts({ quality: q })} />
        ))}
        <span className="flex-1" />
        {run ? (
          <Tooltip label={t('canvas.make.stop')}>
            <button type="button" aria-label={t('canvas.make.stop')} onClick={() => board.stop(id)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[16px] bg-[var(--cv-invert)] text-[var(--cv-on-invert)]"><Square size={11} fill="currentColor" /></button>
          </Tooltip>
        ) : (
          <Tooltip label={t('canvas.tool.run')}>
            <button type="button" aria-label={t('canvas.tool.run')} onClick={() => board.make(id)}
              className={SEND}><ArrowUp size={17} /></button>
          </Tooltip>
        )}
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-[var(--cv-ink-3)]">
        {`${shape.size.replace('x', '×')} · ${shape.fps}fps · ${t('canvas.tool.bloodCost')}`}
      </p>
      {films?.length === 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <p className="text-[12px] leading-snug text-[var(--cv-ink-2)]">{t('canvas.tool.bloodNoRuntime')}</p>
          <button type="button" disabled={picking} onClick={() => { void pickRuntime(); }}
            className="nodrag flex h-7 shrink-0 items-center rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink)] disabled:opacity-60">
            {t('canvas.tool.bloodPick')}
          </button>
        </div>
      ) : null}
      {error ? <div className="mt-2 select-text text-[12px] leading-snug text-red-500">{error}</div> : null}
      {params?.length ? (
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
          {params.map((p) => (
            <Slider
              key={p.name}
              label={p.name}
              value={valueOf(p)}
              min={Number.isFinite(p.min) ? p.min : 0}
              max={Number.isFinite(p.max) ? Math.max(p.max, valueOf(p)) : 100}
              step={p.unit === 'ms' ? 1 : Math.max((p.max - p.min) / 200, 0.001)}
              shown={shownOf(p)}
              hint={filmParamHint(t, p.name, p.help) || undefined}
              onChange={(n) => setOpts({ params: { ...bloodParamsOf(data.toolOpts), [p.name]: n } })}
            />
          ))}
        </div>
      ) : null}
    </Composer>
  );
}

/**
 * A job node's panel (what the AI page's upscaler and modeller did): what it takes from its wires, how it is set, and
 * Run — no words and no model picker, since each asks its own endpoint. Stopped, it keeps what it made.
 */
export function ToolPanel({ id, data }: { id: string; data: ToolData }) {
  const t = useT();
  const board = useBoard();
  const shown = board.single === id && !board.readOnly;
  const run = board.run(id);
  const error = board.error(id);
  const takes = TOOL_TAKES[data.tool];
  const inputs = shown ? board.inputs(id) : [];
  const taking = inputs.filter((i) => i.path && i.media && (takes as readonly string[]).includes(i.media));
  const want = takes.map((m) => t(`canvas.tool.takes.${m}`)).join(t('canvas.tool.or'));
  const setOpts = (patch: Partial<ToolOptions>) => { board.willChange(); board.setData(id, { toolOpts: { ...data.toolOpts, ...patch } }); };
  const engine = data.toolOpts?.engine ?? 'kandinsky';
  const scale = data.toolOpts?.scale ?? 2;
  const faces = meshFacesOf(data.toolOpts);
  const textureSize = meshTextureOf(data.toolOpts);
  const rig = data.toolOpts?.rig === 'human' ? 'human' : 'none';
  const faceLabels: Record<number, string> = { 100000: t('canvas.tool.faces100k'), 300000: t('canvas.tool.faces300k'), 700000: t('canvas.tool.faces700k') };
  /* 程序化影片有它自己的面板：模板、画质、影片自己声明的参数 */
  if (data.tool === 'blood') return <BloodPanel id={id} data={data} />;
  return (
    <Composer id={id} shown={shown} expandable={false}>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="mr-0.5 min-w-0 max-w-[280px] truncate text-[13px] text-[var(--cv-ink-2)]" title={taking.map((i) => i.path).join('\n')}>
          {taking.length ? t('canvas.tool.worksOn').replace('{name}', taking.map((i) => board.fileOf(i.path!)?.name ?? i.path!).join(' · ')) : t('canvas.tool.needs').replace('{what}', want)}
        </span>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--cv-line)]" />
        {data.tool === 'upscale' ? (
          <>
            <Chip label={t('canvas.tool.engineKandinsky')} on={engine === 'kandinsky'} onClick={() => setOpts({ engine: 'kandinsky' })} />
            <Chip label={t('canvas.tool.engineRelay')} on={engine === 'relayvsr'} onClick={() => setOpts({ engine: 'relayvsr' })} />
            <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--cv-line)]" />
            <Chip label="2×" on={scale === 2} onClick={() => setOpts({ scale: 2 })} />
            <Chip label="4×" on={scale === 4} onClick={() => setOpts({ scale: 4 })} />
          </>
        ) : (
          <>
            <span className="shrink-0 text-[12px] text-[var(--cv-ink-3)]">{t('canvas.tool.faces')}</span>
            {MESH_FACES.map((f) => (
              <Chip key={f} label={faceLabels[f] ?? String(f)} on={faces === f} onClick={() => setOpts({ faces: f })} />
            ))}
            <label className="nodrag flex h-7 shrink-0 items-center gap-1 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[12px] text-[var(--cv-ink-2)]">
              {t('canvas.tool.texture')}
              <select
                value={textureSize}
                onChange={(event) => setOpts({ texture: Number(event.target.value) })}
                className="nodrag h-5 bg-transparent text-[12px] text-[var(--cv-ink)] outline-none [&>option]:bg-[var(--cv-float)]">
                {MESH_TEXTURES.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--cv-line)]" />
            <span className="shrink-0 text-[12px] text-[var(--cv-ink-3)]">{t('canvas.tool.rig')}</span>
            <Chip label={t('canvas.tool.rigNone')} on={rig === 'none'} onClick={() => setOpts({ rig: 'none' })} />
            <Chip label={t('canvas.tool.rigHuman')} on={rig === 'human'} onClick={() => setOpts({ rig: 'human' })} />
          </>
        )}
        <span className="flex-1" />
        {run ? (
          <Tooltip label={t('canvas.make.stop')}>
            <button type="button" aria-label={t('canvas.make.stop')} onClick={() => board.stop(id)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[16px] bg-[var(--cv-invert)] text-[var(--cv-on-invert)]"><Square size={11} fill="currentColor" /></button>
          </Tooltip>
        ) : (
          <Tooltip label={`${data.versions?.length ? t('canvas.make.again') : t('canvas.tool.run')} · ${MOD}↵`}>
            <button type="button" aria-label={t('canvas.tool.run')} onClick={() => board.make(id)}
              className={SEND}><ArrowUp size={17} /></button>
          </Tooltip>
        )}
      </div>
      {error ? <div className="mt-2 select-text text-[12px] leading-snug text-red-500">{error}</div> : null}
    </Composer>
  );
}

export function MakePanel({ id, data }: { id: string; data: MakeData }) {
  /* Seed Audio 有它自己的工作台（文字、参考配音、视频翻配）：同一个面板，不复制一份生成表单 */
  return data.make === 'seed-audio'
    ? <SeedAudioMakePanel id={id} data={data} />
    : <MakePanelBody id={id} data={data} />;
}

/**
 * A node that makes something: its panel, under it while it is the one selected. What goes into it first (brought in
 * from the computer, from the board, from the Assets), numbered in its wires' order; its words; with which model and
 * how; Make (⌘↵), or Stop while it is at it.
 */
function MakePanelBody({ id, data }: { id: string; data: MakeData }) {
  const t = useT();
  const board = useBoard();
  const thumb = useThumb();
  const [open, setOpen] = React.useState<string | null>(null);
  /* 改图前后对照：展开时才画那张滑块 */
  const [comparing, setComparing] = React.useState(false);
  /* the words written in a taller box (the panel's ↗) */
  const [expanded, setExpanded] = React.useState(false);
  const shown = board.single === id && !board.readOnly;
  const media = MAKE_MEDIA[data.make];
  const takesPictures = media !== 'audio';
  const inputs = shown ? board.inputs(id) : [];
  const choices = board.choices(data.make);
  const every = board.allChoices(data.make);
  const fallback = board.fallback(data.make);
  const picked = choices.find((c) => c.via === data.via && c.model === data.model) ?? null;
  /* what the model it makes with makes: only that is offered */
  const model = (picked ?? fallback)?.spec;
  /* a voice-over's voice: the library's voices of the service its model is at, or one named by its id */
  const library = useLibraryVoices();
  const language = useLanguage();
  const voices = data.make === 'tts' ? voicesOf(library, serviceOf(picked ?? fallback)) : [];
  const voice = data.make === 'tts' ? (data.opts?.voice ? voices.find((v) => v.id === data.opts?.voice) ?? null : defaultVoice(voices, language)) : null;
  const run = board.run(id);
  const error = board.error(id);
  const unused = board.unused.get(id) ?? 0;
  const set = (patch: Partial<MakeData>) => { board.willChange(); board.setData(id, patch); };
  const prompt = useDraft(data.prompt ?? '', (text) => board.setData(id, { prompt: text }));
  const optimizeMedia = promptMediaForMake(data.make);
  const setOpts = (patch: Partial<NonNullable<MakeData['opts']>>) => set({ opts: { ...data.opts, ...patch } });
  const ratios = data.make === 'image' || data.make === 'video' ? model?.ratios ?? (data.make === 'image' ? IMAGE_RATIOS : VIDEO_RATIOS) : null;
  const range = lengthRange(data.make, model);
  const lengths = model?.only?.length ? model.only
    : range ? [...new Set([range[0], ...(MAKE_LENGTHS[data.make] ?? []).filter((n) => n > range[0] && n < range[1]), range[1]])] : null;
  /* a clip from a first frame is its shape, unless one is picked (computed below, once the frames are known) */
  let ratio = ratioOf(data.opts?.ratio, model);
  const sec = lengthOf(data.make, data.opts?.sec, model);
  /* how a clip is made from what is wired in (its mode), of the ways its model makes them */
  const pictureCount = inputs.filter((i) => i.media === 'image').length;
  /* 一张图在画布上的 URL：文件列表里有的走缩略图，刚生成还没进列表的走 canvas-made 的文件接口 */
  const urlOfPicture = (path?: string) => {
    if (!path) return undefined;
    const listed = board.fileOf(path);
    const small = listed ? thumb(listed) : undefined;
    return small ?? (board.projectId ? api.canvasMadeFile(board.projectId, { path, make: 'image', at: 0 }) : undefined);
  };
  const modes = data.make === 'video' ? modesFor(model) : [];
  const mode = data.make === 'video' ? modeOf(data.opts, model, pictureCount) : null;
  /* a clip made from frames: its first (and last) frame as slots, the pictures wired in filling them in order */
  const pictureInputs = inputs.filter((i) => i.media === 'image');
  /* 扩图（outpaint）：接了一张图、选了往哪边长，就把原图真实尺寸一起记下来（服务端按它算要补多少像素，
     再夹回 1024 上限）。尺寸取画布文件表里的 w/h，不猜。 */
  const expandSource = pictureInputs.length === 1 && pictureInputs[0]?.path ? board.fileOf(pictureInputs[0].path) : null;
  const pickExpand = (side: 'left' | 'right' | 'top' | 'bottom' | 'all' | undefined) => {
    const w = expandSource?.w ?? 0;
    const h = expandSource?.h ?? 0;
    setOpts({ expand: side, expandBase: side && w && h ? `${w}x${h}` : undefined, expandPct: data.opts?.expandPct ?? 50 });
  };
  const slots: Array<{ label: 'first' | 'last'; input: (typeof inputs)[number] | undefined }> = mode === 'first' ? [{ label: 'first', input: pictureInputs[0] }]
    : mode === 'firstLast' ? [{ label: 'first', input: pictureInputs[0] }, { label: 'last', input: pictureInputs[1] }] : [];
  const firstFrame = slots[0]?.input?.path ? board.fileOf(slots[0].input.path) : null;
  if (!data.opts?.ratio && firstFrame) ratio = frameRatio(firstFrame.w, firstFrame.h, model) ?? ratio;
  /* quality tiers where the model declares them: pictures (low..max) and the local H3 clip (speed/quality) */
  const qualities = data.make === 'image' || data.make === 'video' ? model?.qualities ?? null : null;
  /* 加速器（LoRA 配方）：后端只给这台电脑上真能跑的档位（基座兼容 + LoRA 在盘），所以这里可以放心渲染成一个开关。
     不选就是第一档；选了已不存在的档（换了基座）也落回第一档，不会把坏值带进请求。 */
  const accels = data.make === 'video' ? model?.accels ?? null : null;
  const accel = accels ? (data.opts?.accel && accels.includes(data.opts.accel) ? data.opts.accel : accels[0]) : null;
  const accelName = accel ? model?.accelNames?.[accel] ?? accel : null;
  /* LoRA 强度：只有「选了带 LoRA 的加速器」时才有意义，`none` 档不显示滑杆 */
  const loraRange = data.make === 'video' && accel && accel !== 'none' ? model?.loraStrength ?? null : null;
  const preset = presetOf(data.preset);
  const hasPicture = inputs.some((i) => i.media === 'image');
  /* a preset picked: its words go first, and the node is made at its shape and quality */
  const usePreset = (p: CanvasPreset) => {
    set({ preset: p.id, opts: { ...data.opts, ratio: p.ratio, ...(p.quality && qualities?.includes(p.quality) ? { quality: p.quality } : {}) } });
    setOpen(null);
  };
  const quality = qualities ? (data.opts?.quality && qualities.includes(data.opts.quality) ? data.opts.quality : qualities[0]) : null;
  const sizes = model?.sizes?.length ? model.sizes : null;
  /* 分辨率的默认：图片认 1k/2k/4k 的书写习惯，视频认档位顺序（480p 在最前，是 12 GB 卡能跑的那档） */
  const size = sizes ? (data.opts?.size && sizes.includes(data.opts.size) ? data.opts.size
    : data.make === 'image' ? (sizes.find((z) => z === '1k' || z === '720p') ?? sizes[0]!)
    : sizes[0]!) : null;
  const count = data.opts?.count ?? 1;
  /* 种子：只有服务端那几类收它（SEED_KINDS）；留空就是每次随机，写了就固定那一张 */
  const seedable = (SEED_KINDS as readonly string[]).includes(data.make);
  const seed = data.opts?.seed;
  const spec = [data.opts?.format && model?.formats?.includes(data.opts.format) ? data.opts.format.toUpperCase() : null, ratios ? ratio : null, quality ? t(`canvas.make.qualities.${quality}`) : null, size ? size.toUpperCase() : null,
    /* 扩图也进概览：这一版是往外扩的，看得出来 */
    data.make === 'image' && data.opts?.expand ? `${t('canvas.make.expand')} ${data.opts.expandPct ?? 50}%` : null,
    /* 加速器与强度也进概览：一眼看出这一条走的是哪套配方 */
    accelName ? (loraRange ? `${accelName}·${(data.opts?.loraStrength ?? 1).toFixed(1)}` : accelName) : null,
    lengths && sec !== null ? t('canvas.make.seconds').replace('{n}', String(sec)) : null,
    /* 种子也进概览：这一版是不是固定的，看得出来 */
    seedable && seed !== undefined ? t('canvas.make.seedShown').replace('{n}', String(seed)) : null,
    t(data.make === 'image' ? 'canvas.make.countPictures' : 'canvas.make.countOthers').replace('{n}', String(count))].filter(Boolean).join(' · ');
  const assetRows = board.files.filter((f) => (f.kind === 'image' || (data.make === 'video' && f.kind === 'video')) && !inputs.some((i) => i.path === f.path))
    .map((f) => { const src = thumb(f); return { key: f.path, value: f.path, label: f.name, note: f.dir || undefined, icon: src ? <img src={src} alt="" className="h-8 w-11 rounded-[6px] object-cover" /> : <Images size={15} /> }; });
  return (
    <Composer id={id} shown={shown} expanded={expanded} setExpanded={setExpanded}>
        {!takesPictures ? (
          /* a sound is a voice-over, music or a sound effect: each made by its own models */
          <div className="flex items-center gap-1 pr-9">
            <div className="flex items-center gap-0.5 rounded-[8px] bg-[var(--cv-chip)] p-0.5">
              {(['tts', 'music', 'sfx'] as const).map((k) => (
                <button key={k} type="button" onClick={() => { if (k !== data.make) set({ make: k, via: undefined, model: undefined }); }}
                  className={`flex h-6 items-center gap-1 rounded-[8px] px-2.5 text-[12px] transition ${k === data.make ? 'bg-[var(--cv-float-hover)] text-[var(--cv-ink)] shadow-sm' : 'text-[var(--cv-ink-2)] hover:text-[var(--cv-ink)]'}`}>
                  {k === 'tts' ? <Mic size={12} /> : k === 'music' ? <Music size={12} /> : <AudioLines size={12} />}{t(`canvas.make.${k}`)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {takesPictures ? (
          <div className="flex items-center gap-1 pr-9">
            <button type="button" className={CHIP} onClick={() => board.upload(id, 'input')}><Plus size={13} />{t('canvas.panel.upload')}</button>
            <button type="button" className={CHIP} onClick={() => board.pick(id)}><LayoutGrid size={13} />{t('canvas.panel.fromBoard')}</button>
            <Popover open={open === 'assets'} onOpenChange={(v) => setOpen(v ? 'assets' : null)} placement="auto"
              trigger={<button type="button" className={CHIP} onClick={() => setOpen(open === 'assets' ? null : 'assets')}><Images size={13} />{t('canvas.panel.fromAssets')}</button>}>
              <Listing rows={assetRows} empty={t('canvas.panel.nothingInAssets')} onPick={(path) => { board.wireIn(id, { path }); setOpen(null); }} />
            </Popover>
            {/* the libraries, for this node: a character's portrait, a style (a picture), an effect (a clip) */}
            <button type="button" className={CHIP} onClick={() => board.openLibrary('characters', id)}><UserRound size={13} />{t('canvas.characters.chip')}</button>
            {data.make === 'image' ? <button type="button" className={CHIP} onClick={() => board.openLibrary('styles', id)}><Palette size={13} />{t('canvas.library.styleChip')}</button> : null}
            {data.make === 'video' ? <button type="button" className={CHIP} onClick={() => board.openLibrary('effects', id)}><Clapperboard size={13} />{t('canvas.library.effectChip')}</button> : null}
          </div>
        ) : null}
        {inputs.length || slots.length ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {/* the frames a clip is made between, each a slot: filled by what is wired in, in order, or empty to fill */}
            {slots.map((slot, i) => {
              const input = slot.input;
              const file = input?.path ? board.fileOf(input.path) : null;
              const src = thumb(file);
              return input ? (
                <div key={input.edge} className="group/input relative h-12 w-12 overflow-hidden rounded-[8px] bg-[var(--cv-chip)] ring-1 ring-[var(--cv-float-line)]" title={file?.name ?? input.path}>
                  {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-[var(--cv-label)]"><Images size={16} /></span>}
                  <span className="absolute inset-x-0 top-0 bg-black/60 py-px text-center text-[10px] font-medium text-white">{t(`canvas.slots.${slot.label}`)}</span>
                  <button type="button" aria-label={t('canvas.removeWire')} onClick={() => board.unwire(input.edge)}
                    className="absolute bottom-0.5 right-0.5 hidden h-4 w-4 items-center justify-center rounded-[6px] bg-black/70 text-white group-hover/input:flex"><X size={10} /></button>
                </div>
              ) : (
                <Popover key={`slot-${i}`} open={open === `slot-${i}`} onOpenChange={(v) => setOpen(v ? `slot-${i}` : null)} placement="auto"
                  trigger={(
                    <button type="button" onClick={() => setOpen(open === `slot-${i}` ? null : `slot-${i}`)}
                      className="flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-[8px] border border-dashed !border-[var(--cv-line)] text-[var(--cv-ink-2)] transition hover:!border-[var(--cv-ring)] hover:text-[var(--cv-ink)]">
                      <Plus size={14} /><span className="text-[10px] leading-none">{t(`canvas.slots.${slot.label}`)}</span>
                    </button>
                  )}>
                  <div className={`w-[176px] p-1 ${CARD}`}>
                    <button type="button" className={`${PICK} w-full`} onClick={() => { setOpen(null); board.upload(id, 'input'); }}><Plus size={14} />{t('canvas.panel.upload')}</button>
                    <button type="button" className={`${PICK} w-full`} onClick={() => { setOpen(null); board.pick(id); }}><LayoutGrid size={14} />{t('canvas.panel.fromBoard')}</button>
                    <button type="button" className={`${PICK} w-full`} onClick={() => setOpen('assets')}><Images size={14} />{t('canvas.panel.fromAssets')}</button>
                  </div>
                </Popover>
              );
            })}
            {inputs.filter((input) => !slots.some((s) => s.input?.edge === input.edge)).map((input) => {
              const i = inputs.indexOf(input);
              const file = input.path ? board.fileOf(input.path) : null;
              const src = thumb(file);
              return (
                <div key={input.edge} className="group/input relative h-10 w-10 overflow-hidden rounded-[8px] bg-[var(--cv-chip)] ring-1 ring-[var(--cv-float-line)]"
                  title={input.text ?? file?.name ?? input.path}>
                  {src ? <img src={src} alt="" className="h-full w-full object-cover" />
                    : input.text != null ? <span className="flex h-full w-full items-center justify-center text-[var(--cv-ink-2)]"><AlignLeft size={16} /></span>
                      : <span className="flex h-full w-full items-center justify-center text-[var(--cv-label)]">{file?.kind === 'audio' ? <Music size={16} /> : <Video size={16} />}</span>}
                  <span className="absolute left-0.5 top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-black/75 px-1 text-[10px] font-medium text-white">{i + 1}</span>
                  <button type="button" aria-label={t('canvas.removeWire')} onClick={() => board.unwire(input.edge)}
                    className="absolute right-0.5 top-0.5 hidden h-4 w-4 items-center justify-center rounded-[6px] bg-black/70 text-white group-hover/input:flex"><X size={10} /></button>
                </div>
              );
            })}
          </div>
        ) : null}
        {data.make === 'image' && !pictureInputs.length && (data.versions?.length ?? 0) > 0 ? (
          /* 有版本、没接线：面板里一个参考图控件都不会出现，最容易被当成"控件坏了"。
             这里直说这张是版本，想图生图/扩图得用「上传作输入」接一张。 */
          <p className="mt-1.5 text-[11px] leading-snug text-[var(--cv-ink-3)]">{t('canvas.make.versionOnlyHint')}</p>
        ) : null}
        {data.make === 'image' && (data.opts?.mask || data.opts?.markup) ? (
          <div className="mt-2.5 flex items-center gap-1">
            {/* what of the first picture is redrawn: a mask or the changes drawn on it, kept with the node */}
            <span className="group/redraw flex h-6 items-center gap-1 rounded-[8px] bg-[color-mix(in_srgb,var(--cv-edge-lit)_18%,transparent)] px-2 text-[13px] text-[var(--cv-ink)]">
              <button type="button" aria-label={t('canvas.redraw.remove')} onClick={() => setOpts({ mask: undefined, markup: undefined })}
                className="-ml-0.5 hidden h-4 w-4 items-center justify-center rounded-[6px] text-[var(--cv-ink-2)] hover:text-[var(--cv-ink)] group-hover/redraw:flex"><X size={12} /></button>
              <Brush size={13} className="group-hover/redraw:hidden" />{t(data.opts?.mask ? 'canvas.redraw.withMask' : 'canvas.redraw.withMarkup')}
            </span>
          </div>
        ) : null}
        {preset ? (
          <div className="mt-2.5 flex items-center gap-1">
            <span className="group/preset flex h-6 items-center gap-1 rounded-[8px] bg-[color-mix(in_srgb,var(--cv-edge-lit)_18%,transparent)] px-2 text-[13px] text-[var(--cv-ink)]">
              <button type="button" aria-label={t('canvas.presets.remove')} onClick={() => set({ preset: undefined })}
                className="-ml-0.5 hidden h-4 w-4 items-center justify-center rounded-[6px] text-[var(--cv-ink-2)] hover:text-[var(--cv-ink)] group-hover/preset:flex"><X size={12} /></button>
              <LayoutDashboard size={13} className="group-hover/preset:hidden" />{t(`canvas.presets.names.${preset.id}`)}
            </span>
          </div>
        ) : null}
        {optimizeMedia ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2" data-canvas-prompt-optimize={optimizeMedia}>
            {optimizeMedia === 'image' ? (
              <ReversePromptButton
                imageRef={pickImageRef(imageInputPaths(inputs))}
                imageChoices={imageInputPaths(inputs)}
                projectId={board.projectId}
                text={prompt.props.value}
                onApply={(next) => prompt.set(next)}
                variant="canvas"
              />
            ) : null}
            <PromptOptimizeButton
              text={prompt.props.value}
              media={optimizeMedia}
              projectId={board.projectId}
              onApply={(next) => prompt.set(next)}
              variant="canvas"
            />
          </div>
        ) : null}
        <textarea
          {...prompt.props}
          rows={expanded ? 14 : 3}
          onFocus={board.willChange}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') event.currentTarget.blur();
            else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); board.make(id); }
          }}
          placeholder={preset ? t('canvas.presets.hint') : t(`canvas.panel.placeholder.${data.make}`)}
          className={PROMPT}
        />
        <div className={COMPOSER_FOOTER}>
          {every.length ? (
            <Popover open={open === 'model'} onOpenChange={(v) => setOpen(v ? 'model' : null)} placement="auto"
              trigger={(
                <button type="button" className={`${PICK} ${choices.length ? '' : 'text-amber-500 hover:text-amber-400'}`} onClick={() => setOpen(open === 'model' ? null : 'model')}>
                  <Sparkles size={14} /><span className="max-w-[180px] truncate">{(picked ?? fallback)?.name ?? t('canvas.panel.connect')}</span><ChevronDown size={13} />
                </button>
              )}>
              <ModelPicker choices={every} picked={picked} fallback={fallback}
                onPick={(choice) => { set({ via: choice?.via, model: choice?.model, ...(choice?.kind && choice.kind !== data.make ? { make: choice.kind } : {}) }); setOpen(null); }}
                onConnect={() => { setOpen(null); board.openSettings(); }} />
            </Popover>
          ) : (
            <Tooltip label={t('canvas.make.noService')}>
              <button type="button" onClick={board.openSettings} className={`${PICK} whitespace-nowrap text-amber-500 hover:text-amber-400`}>{t('canvas.panel.connect')}</button>
            </Tooltip>
          )}
          {data.make === 'tts' && every.length ? (
            <Popover open={open === 'voice'} onOpenChange={(v) => setOpen(v ? 'voice' : null)} placement="auto"
              trigger={(
                <button type="button" className={PICK} onClick={() => setOpen(open === 'voice' ? null : 'voice')}>
                  {voice ? <span className="h-4 w-4 shrink-0 rounded-full" style={voiceLook(voice)} /> : <Mic size={14} />}
                  <span className="max-w-[160px] truncate">{voice?.name ?? data.opts?.voice ?? t('canvas.voice.pick')}</span><ChevronDown size={13} />
                </button>
              )}>
              {voices.length ? <VoicePicker voices={voices} picked={voice?.id} onPick={(v) => { setOpts({ voice: v }); setOpen(null); }} />
                : <VoiceId value={data.opts?.voice} onPick={(v) => { setOpts({ voice: v }); setOpen(null); }} />}
            </Popover>
          ) : null}
          {mode ? (
            <Popover open={open === 'mode'} onOpenChange={(v) => setOpen(v ? 'mode' : null)} placement="auto"
              trigger={(
                <button type="button" className={PICK} onClick={() => setOpen(open === 'mode' ? null : 'mode')}>
                  <Film size={14} /><span className="truncate">{t(`canvas.modes.${mode}`)}</span><ChevronDown size={13} />
                </button>
              )}>
              <div className={`w-[248px] p-1 ${CARD}`}>
                <div className="flex h-7 items-center px-2 text-[12px] font-medium text-[var(--cv-ink-3)]">{t('canvas.modes.title')}</div>
                {/* every way its model makes a clip: one that needs pictures shows where they go once picked */}
                {VIDEO_MODES.map((m: VideoMode) => {
                  const off = !modes.includes(m);
                  return (
                    <button key={m} type="button" disabled={off} onClick={() => { setOpts({ mode: m, frames: undefined }); setOpen(null); }}
                      title={off ? t('canvas.modes.notThisModel') : undefined}
                      className={`flex w-full items-start gap-2 rounded-[8px] px-2 py-1.5 text-left ${off ? 'text-[var(--cv-ink-3)]' : 'text-[var(--cv-ink)] hover:bg-[var(--cv-float-hover)]'} ${m === mode ? 'bg-[var(--cv-float-hover)]' : ''}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] leading-5">{t(`canvas.modes.${m}`)}</span>
                        <span className="block text-[12px] leading-snug text-[var(--cv-ink-3)]">{t(off ? 'canvas.modes.notThisModel' : `canvas.modes.about.${m}`)}</span>
                      </span>
                      {m === mode ? <Check size={14} className="mt-0.5 shrink-0 text-[var(--cv-ink-2)]" /> : null}
                    </button>
                  );
                })}
              </div>
            </Popover>
          ) : null}
          {spec ? (
            <>
              <span className="mx-0.5 h-4 w-px bg-[var(--cv-float-line)]" />
              <Popover open={open === 'spec'} onOpenChange={(v) => setOpen(v ? 'spec' : null)} placement="top" align="center"
                trigger={(
                  <button type="button" className={PICK} onClick={() => setOpen(open === 'spec' ? null : 'spec')}>
                    {ratios ? <RatioIcon ratio={ratio} /> : null}<span className="truncate">{spec}</span><ChevronDown size={13} />
                  </button>
                )}>
                {/* as the node canvases people know lay it out: each part titled, its choices in a row */}
                <div className={`w-[340px] space-y-3.5 p-3.5 ${CARD}`}>
                  {ratios && data.make === 'video' ? (
                    <div>
                      <div className={OPTION_TITLE}>{t('canvas.make.ratio')}</div>
                      <div className="grid grid-cols-5 gap-1">
                        {ratios.map((r) => (
                          <button key={r} type="button" onClick={() => setOpts({ ratio: r })}
                            className={`flex h-[50px] flex-col items-center justify-center gap-1 ${OPTION} ${r === ratio ? OPTION_ON : OPTION_OFF}`}>
                            <RatioIcon ratio={r} size={16} />{r}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {qualities ? (
                    <Choices title={t('canvas.make.quality')} columns={3} items={qualities.map((q) => ({ key: q, label: t(`canvas.make.qualities.${q}`), on: q === quality, pick: () => setOpts({ quality: q }) }))} />
                  ) : null}
                  {data.make === 'image' && model?.magic ? (
                    /* Ideogram 的 Magic Prompt：一句话先被改写成官方口径的长提示词，再出图（慢一些，细节多很多） */
                    <div>
                      <Choices title={t('canvas.make.magic')} columns={2} items={[
                        { key: 'on', label: t('canvas.make.on'), on: data.opts?.magic === true, pick: () => setOpts({ magic: true }) },
                        { key: 'off', label: t('canvas.make.off'), on: data.opts?.magic !== true, pick: () => setOpts({ magic: false }) },
                      ]} />
                      <p className="mt-1 text-[11px] leading-snug text-[var(--cv-ink-3)]">{t('canvas.make.magicHint')}</p>
                    </div>
                  ) : null}
                  {data.make === 'image' && model?.snapback && pictureCount === 1 ? (
                    /* Snapback：改图后只把改动贴回原图，其余像素逐位不变（要正好一张参考图） */
                    <div>
                      <Choices title={t('canvas.make.snapback')} columns={2} items={[
                        { key: 'on', label: t('canvas.make.on'), on: data.opts?.snapback === true, pick: () => setOpts({ snapback: true }) },
                        { key: 'off', label: t('canvas.make.off'), on: data.opts?.snapback !== true, pick: () => setOpts({ snapback: false }) },
                      ]} />
                      <p className="mt-1 text-[11px] leading-snug text-[var(--cv-ink-3)]">{t('canvas.make.snapbackHint')}</p>
                    </div>
                  ) : null}
                  {accels && accels.length > 1 ? (
                    /* 独立 LoRA 开关：档位就是后端给出的「基座 × 加速器」兼容清单，拨不到清单外的值 */
                    <Choices title={t('canvas.make.accelerator')} columns={accels.length}
                      items={accels.map((one) => ({ key: one, label: model?.accelNames?.[one] ?? one, on: one === accel, pick: () => setOpts({ accel: one }) }))} />
                  ) : null}
                  {loraRange ? (
                    /* LoRA 强度：1.0 是训练值，标出来，让人知道往两边调各是什么效果 */
                    <Slider label={t('canvas.make.loraStrength')} value={Math.round((data.opts?.loraStrength ?? 1) * 10)}
                      min={Math.round(loraRange[0] * 10)} max={Math.round(loraRange[1] * 10)} step={1}
                      shown={t('canvas.make.loraStrengthShown').replace('{n}', (data.opts?.loraStrength ?? 1).toFixed(1))}
                      hint={t('canvas.make.loraStrengthHint')} mark={{ at: 10, label: t('canvas.make.loraStrengthMark') }}
                      onChange={(n) => setOpts({ loraStrength: n / 10 })} />
                  ) : null}
                  {data.make === 'image' && pictureInputs.length > 1 ? (
                    /* 多图参考：接了 edit LoRA 时这个值生效，越高越贴近参考图（1 = 训练值） */
                    <Slider label={t('canvas.make.refStrength')} value={Math.round((data.opts?.refStrength ?? 1) * 10)} min={5} max={15} step={1}
                      shown={t('canvas.make.refStrengthShown').replace('{n}', ((data.opts?.refStrength ?? 1)).toFixed(1))}
                      hint={t('canvas.make.refStrengthHint')}
                      /* 1.0 是训练值：标出来，让人知道该往下调（更像提示词）而不是一味往上 */
                      mark={{ at: 10, label: t('canvas.make.refStrengthMark') }}
                      onChange={(n) => setOpts({ refStrength: n / 10 })} />
                  ) : null}
                  {data.make === 'image' && pictureInputs[0]?.path && data.path ? (
                    /* 改图前后对照：接进来的那张参考图 vs 这次的结果，一条竖线拖开看 */
                    <div>
                      <button type="button" onClick={() => setComparing((v) => !v)}
                        className={`${CHIP} w-full justify-center gap-1.5`}>
                        {comparing ? t('canvas.make.compareHide') : t('canvas.make.compareShow')}
                      </button>
                      {comparing ? (
                        <div className="relative mt-1.5 h-[240px] overflow-hidden rounded-[8px] bg-[var(--cv-chip)] ring-1 ring-[var(--cv-float-line)]">
                          <CompareSlider before={urlOfPicture(pictureInputs[0].path)!} after={urlOfPicture(data.path)!}
                            beforeLabel={t('canvas.make.compareBefore')} afterLabel={t('canvas.make.compareAfter')} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {data.make === 'image' && pictureInputs.length && !data.opts?.mask ? (
                    /* 图生图：接了一张图就按它改。幅度低贴近原图（换背景、调细节），高则整个画面重画。
                       局部重绘（mask）时引擎把 denoise 钉在 1，这个滑块不起作用，所以那种情况不显示。
                       扩图时同样钉在 1（扩出来的地方必须重画），也不显示。 */
                    data.opts?.expand ? null : (
                      <Slider label={t('canvas.make.strength')} value={Math.round((data.opts?.strength ?? 0.6) * 100)} min={5} max={95} step={5}
                        shown={t('canvas.make.strengthShown').replace('{n}', String(Math.round((data.opts?.strength ?? 0.6) * 100)))}
                        hint={t('canvas.make.strengthHint')}
                        onChange={(n) => setOpts({ strength: n / 100 })} />
                    )
                  ) : null}
                  {data.make === 'image' && pictureInputs.length === 1 && !data.opts?.mask && expandSource ? (
                    /* 扩图：接了一张图才有意义。往哪边长、长多少；成品尺寸到 1024 就停，服务端会自动收幅度。
                       扩图与「重绘」互斥（都是整块补画），选了扩图就不再显示重绘的强度滑块。 */
                    <>
                      <Choices title={t('canvas.make.expand')} columns={3} items={[
                        { key: 'off', label: t('canvas.make.expandOff'), on: !data.opts?.expand, pick: () => pickExpand(undefined) },
                        { key: 'left', label: t('canvas.make.expandLeft'), on: data.opts?.expand === 'left', pick: () => pickExpand('left') },
                        { key: 'right', label: t('canvas.make.expandRight'), on: data.opts?.expand === 'right', pick: () => pickExpand('right') },
                        { key: 'top', label: t('canvas.make.expandTop'), on: data.opts?.expand === 'top', pick: () => pickExpand('top') },
                        { key: 'bottom', label: t('canvas.make.expandBottom'), on: data.opts?.expand === 'bottom', pick: () => pickExpand('bottom') },
                        { key: 'all', label: t('canvas.make.expandAll'), on: data.opts?.expand === 'all', pick: () => pickExpand('all') },
                      ]} />
                      {data.opts?.expand ? (
                        <Slider label={t('canvas.make.expandPct')} value={data.opts?.expandPct ?? 50} min={10} max={100} step={5}
                          shown={t('canvas.make.expandShown').replace('{n}', String(data.opts?.expandPct ?? 50))}
                          hint={t('canvas.make.expandHint')}
                          onChange={(n) => setOpts({ expandPct: n })} />
                      ) : null}
                    </>
                  ) : null}
                  {sizes ? (
                    /* 视频的 480p 是 12 GB 卡能跑的档，720p 以上要换大显存机器，标签上直接说明 */
                    <Choices title={t('canvas.make.size')} columns={Math.min(4, sizes.length)} items={sizes.map((z) => ({
                      key: z, label: data.make === 'video' && z !== '480p' ? `${z.toUpperCase()} ${t('canvas.make.sizeBig')}` : z.toUpperCase(),
                      on: z === size, pick: () => setOpts({ size: z }) }))} />
                  ) : null}
                  {model?.transparent ? (
                    <Choices title={t('canvas.make.background')} columns={2} items={[
                      { key: 'auto', label: t('canvas.make.backgroundAuto'), on: !data.opts?.transparent, pick: () => setOpts({ transparent: undefined }) },
                      { key: 'none', label: t('canvas.make.backgroundNone'), on: Boolean(data.opts?.transparent), pick: () => setOpts({ transparent: true }) },
                    ]} />
                  ) : null}
                  {data.make === 'image' && model?.formats?.length ? (
                    <>
                      <Choices title={t('canvas.make.format')} columns={3} items={(['png', 'gif', 'svg'] as const).filter((f) => f === 'png' || model.formats!.includes(f)).map((f) => ({
                        key: f, label: t(`canvas.make.formats.${f}`), on: (data.opts?.format ?? 'png') === f, pick: () => setOpts({ format: f === 'png' ? undefined : f }),
                      }))} />
                      {data.opts?.format === 'gif' ? (
                        <div className="space-y-2.5">
                          <Slider label={t('canvas.make.gifFrames')} value={data.opts.gifFrames ?? GIF_FRAMES} min={2} max={16} step={1}
                            shown={t('canvas.make.gifFramesN').replace('{n}', String(data.opts.gifFrames ?? GIF_FRAMES))} onChange={(n) => setOpts({ gifFrames: n })} />
                          <Slider label={t('canvas.make.frameMs')} value={data.opts.frameMs ?? GIF_FRAME_MS} min={60} max={1000} step={20}
                            shown={t('canvas.make.gifLoop').replace('{ms}', String(data.opts.frameMs ?? GIF_FRAME_MS)).replace('{s}', (((data.opts.gifFrames ?? GIF_FRAMES) * (data.opts.frameMs ?? GIF_FRAME_MS)) / 1000).toFixed(1))}
                            onChange={(n) => setOpts({ frameMs: n })} />
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  {ratios && data.make !== 'video' ? (
                    <div>
                      <div className={OPTION_TITLE}>{t('canvas.make.ratio')}</div>
                      <div className="grid grid-cols-5 gap-1">
                        {ratios.map((r) => (
                          <button key={r} type="button" onClick={() => setOpts({ ratio: r })}
                            className={`flex h-[50px] flex-col items-center justify-center gap-1 ${OPTION} ${r === ratio ? OPTION_ON : OPTION_OFF}`}>
                            <RatioIcon ratio={r} size={16} />{r}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {lengths && range && sec !== null ? (
                    /* 视频给 5 / 10 / 15 三档（只列模型允许的），其余类型仍按范围滑 */
                    data.make === 'video' ? (
                      <Choices title={t('canvas.make.length')}
                        columns={Math.min(6, (model?.only?.length ? model.only : lengths.filter((n) => n >= range[0] && n <= range[1])).length)}
                        items={(model?.only?.length ? model.only : lengths.filter((n) => n >= range[0] && n <= range[1]))
                          .map((n) => ({ key: String(n), label: t('canvas.make.seconds').replace('{n}', String(n)), on: n === sec, pick: () => setOpts({ sec: n }) }))} />
                    ) : model?.only?.length ? (
                      <Choices title={t('canvas.make.length')} columns={Math.min(6, lengths.length)} items={lengths.map((n) => ({ key: String(n), label: t('canvas.make.seconds').replace('{n}', String(n)), on: n === sec, pick: () => setOpts({ sec: n }) }))} />
                    ) : (
                      <Slider label={t('canvas.make.length')} value={sec} min={range[0]} max={range[1]} step={1}
                        shown={t('canvas.make.seconds').replace('{n}', String(sec))} onChange={(n) => setOpts({ sec: n })} />
                    )
                  ) : null}
                  <Choices title={t('canvas.make.count')} columns={3} items={MAKE_COUNTS.map((c) => ({ key: String(c), label: t(data.make === 'image' ? 'canvas.make.countPictures' : 'canvas.make.countOthers').replace('{n}', String(c)), on: c === count, pick: () => setOpts({ count: c > 1 ? c : undefined }) }))} />
                  {seedable ? (
                    /* 种子：写死了就是那一张（可以复现），留空每次随机。服务端那几类才收它 */
                    <div>
                      <div className={OPTION_TITLE}>{t('canvas.make.seed')}</div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number" min={0} max={2147483647} step={1} value={seed ?? ''}
                          placeholder={t('canvas.make.seedRandom')}
                          aria-label={t('canvas.make.seed')}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            if (!raw) { setOpts({ seed: undefined }); return; }
                            const n = Number(raw);
                            setOpts({ seed: Number.isFinite(n) ? Math.max(0, Math.min(2147483647, Math.trunc(n))) : undefined });
                          }}
                          className="h-8 w-32 rounded-[8px] bg-[var(--cv-chip)] px-2 text-[13px] tabular-nums text-[var(--cv-ink)] outline-none"
                        />
                        <button type="button" onClick={() => setOpts({ seed: Math.floor(Math.random() * 2147483648) })} className={PICK}>{t('canvas.make.seedRoll')}</button>
                        {seed !== undefined ? <button type="button" onClick={() => setOpts({ seed: undefined })} className={PICK}>{t('canvas.make.seedClear')}</button> : null}
                      </div>
                      <p className="mt-1.5 text-[12px] leading-snug text-[var(--cv-ink-3)]">{t('canvas.make.seedHint')}</p>
                      {/* 固定了种子又要一次做多张：同一个种子、同一条提示词，引擎多半给同一份 —— 说清楚，别让人以为会得到几张不同的 */}
                      {seed !== undefined && count > 1 ? (
                        <p className="mt-1 text-[12px] leading-snug text-amber-500">{t('canvas.make.seedWithCount')}</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </Popover>
            </>
          ) : null}
          {data.make === 'image' ? (
            <Popover open={open === 'presets'} onOpenChange={(v) => setOpen(v ? 'presets' : null)} placement="top" align="center"
              trigger={(
                <Tooltip label={t('canvas.presets.title')}>
                  <button type="button" aria-label={t('canvas.presets.title')} onClick={() => setOpen(open === 'presets' ? null : 'presets')}
                    className={`flex h-8 w-8 items-center justify-center rounded-[8px] transition hover:bg-[var(--cv-float-hover)] ${preset ? 'text-[var(--cv-edge-lit)]' : 'text-[var(--cv-ink)]'}`}><LayoutDashboard size={16} /></button>
                </Tooltip>
              )}>
              <div className={`grid w-[520px] grid-cols-2 gap-x-3 p-3 ${CARD}`}>
                {[PRESET_GROUPS.slice(0, 2), PRESET_GROUPS.slice(2)].map((column, ci) => (
                  <div key={ci}>
                    {column.map((group) => (
                      <div key={group} className="mb-2">
                        <div className="flex h-7 items-center px-2 text-[12px] font-medium text-[var(--cv-ink-2)]">{t(`canvas.presets.groups.${group}`)}</div>
                        {PRESETS.filter((p) => p.group === group).map((p) => {
                          const off = p.fromPicture && !hasPicture;
                          return (
                            <button key={p.id} type="button" disabled={off} onClick={() => usePreset(p)} title={off ? t('canvas.presets.needsPicture') : undefined}
                              className={`flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-[13px] transition ${off ? 'text-[var(--cv-ink-3)]' : 'text-[var(--cv-ink)] hover:bg-[var(--cv-float-hover)]'} ${preset?.id === p.id ? 'bg-[var(--cv-float-hover)]' : ''}`}>
                                <LayoutDashboard size={14} className="shrink-0 opacity-70" />{t(`canvas.presets.names.${p.id}`)}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </Popover>
          ) : null}
          <span className="flex-1" />
          {unused ? <span className="mr-1 truncate text-[12px] text-[var(--cv-label)]">{t('canvas.make.unused').replace('{n}', String(unused))}</span> : null}
          {run ? (
            <Tooltip label={t('canvas.make.stop')}>
              <button type="button" aria-label={t('canvas.make.stop')} onClick={() => board.stop(id)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[16px] bg-[var(--cv-invert)] text-[var(--cv-on-invert)]"><Square size={11} fill="currentColor" /></button>
            </Tooltip>
          ) : (
            <Tooltip label={`${(data.versions?.length ? t('canvas.make.again') : t('canvas.make.run'))} · ${MOD}↵`}>
              <button type="button" aria-label={t('canvas.make.run')} disabled={!choices.length} onClick={() => board.make(id)}
                className={SEND}><ArrowUp size={17} /></button>
            </Tooltip>
          )}
        </div>
        {error ? <div className="mt-2 select-text text-[12px] leading-snug text-red-500">{error}</div> : null}
    </Composer>
  );
}

/**
 * A Seed Audio node's panel: the workbench the AI page opens, stacked, with what it made becoming the node's newest
 * version (an audio card on the board, played by components/canvas/sound). Its own request and its own errors stay
 * there; this only says where the result goes, and where a missing service is connected.
 */
function SeedAudioMakePanel({ id, data }: { id: string; data: MakeData }) {
  const board = useBoard();
  const shown = board.single === id && !board.readOnly;
  const keep = (made: SeedAudioMade) => {
    board.willChange();
    board.setData(id, {
      path: made.path,
      versions: [...(data.versions ?? []).filter((path) => path !== made.path), made.path],
    });
  };
  return (
    <NodeToolbar nodeId={id} isVisible={shown} position={Position.Bottom} offset={14}>
      <div data-canvas-composer="" className={`nodrag nopan nowheel max-h-[76vh] w-[min(660px,86vw)] overflow-y-auto ${PANEL}`}
        onKeyDown={(event) => event.stopPropagation()}>
        <SeedAudioPanel folder={board.folder ?? null} projectId={board.projectId ?? null} stacked
          onMade={keep} onOpenSettings={() => board.openSettings()} />
      </div>
    </NodeToolbar>
  );
}

/**
 * A text node's panel (in the app with a chat): what to write, written into it by the person's own agent from that and
 * the words wired in. Its words are theirs to change after.
 */
export function NotePanel({ id }: { id: string }) {
  const t = useT();
  const board = useBoard();
  const [ask, setAsk] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [attachments, setAttachments] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const write = board.write;
  const upload = board.uploadWritingFiles;
  const Picker = studioHost?.canvasWriting?.Picker;
  if (!write) return null;
  const shown = board.single === id && !board.readOnly;
  const wired = shown ? board.inputs(id).filter((i) => i.text != null).length : 0;
  const canSend = !busy && !uploading && Boolean(ask.trim() || wired || attachments.length);
  const attach = async (files: File[]) => {
    if (!upload || !files.length || uploading || busy) return;
    if (files.length + attachments.length > WRITING_ATTACHMENT_LIMIT || files.some((file) => !writingAttachmentKind(file.name))) {
      setError(t('canvas.write.attachTypes').replace('{n}', String(WRITING_ATTACHMENT_LIMIT)));
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const kept = await upload(files, (_index, _progress, path) => {
        if (path) setAttachments((current) => [...new Set([...current, path])]);
      });
      setAttachments((current) => [...new Set([...current, ...kept])]);
    } catch (error) {
      setError(error instanceof Error ? error.message : t('assets.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };
  const send = () => {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    /* written: the ask is done; refused: it stays, to send again */
    void write(id, ask.trim(), attachments).then((why) => {
      setBusy(false);
      setError(why);
      if (!why) { setAsk(''); setAttachments([]); setExpanded(false); }
    });
  };
  return (
    <Composer id={id} shown={shown} expanded={expanded} setExpanded={setExpanded}>
        <div className="flex h-6 items-center gap-1 pr-9">
          {upload ? <label className={`relative focus-within:outline ${CHIP} ${busy || uploading ? 'opacity-60' : 'cursor-pointer'}`} title={t('canvas.write.attach')}>
            <input type="file" multiple accept={WRITING_ATTACHMENT_ACCEPT} disabled={busy || uploading} aria-label={t('canvas.write.attach')}
              className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default" onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                void attach(files);
              }} />
            <Plus size={13} />{t('canvas.panel.upload')}
          </label> : null}
          {uploading ? <span role="status" className="truncate text-xs text-[var(--cv-label)]">{t('canvas.importUploading')}</span> : null}
        </div>
        {attachments.length ? <div className="mt-2.5 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
          {attachments.map((path) => {
            const name = path.split('/').pop() ?? path;
            return <span key={path} className="inline-flex max-w-full items-center gap-1 rounded-[6px] bg-[var(--cv-chip)] px-2 py-1 text-xs text-[var(--cv-ink-2)]">
              <span className="truncate" title={name}>{name}</span>
              <button type="button" disabled={busy || uploading} aria-label={`${t('canvas.remove')} ${name}`} onClick={() => setAttachments((current) => current.filter((item) => item !== path))}>
                <X size={12} />
              </button>
            </span>;
          })}
        </div> : null}
        <textarea
          value={ask}
          rows={expanded ? 14 : 3}
          disabled={busy}
          onChange={(event) => { setAsk(event.target.value); setError(null); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') event.currentTarget.blur();
            else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send(); }
          }}
          placeholder={t('canvas.write.placeholder')}
          className={`${PROMPT} disabled:opacity-60`}
        />
        <div className={COMPOSER_FOOTER}>
          {Picker ? <Picker triggerClassName={PICK} /> : <span className={PICK}>
            <Sparkles size={14} className="shrink-0" /><span className="truncate">{t('canvas.write.by')}</span>
          </span>}
          {busy ? <span role="status" className="truncate text-[12px] text-[var(--cv-label)]">{t('canvas.write.busy')}</span> : null}
          <span className="flex-1" />
          {wired ? <span className="mr-1 truncate text-[12px] text-[var(--cv-label)]">{t('canvas.write.wired').replace('{n}', String(wired))}</span> : null}
          <Tooltip label={`${t('canvas.write.run')} · ${MOD}↵`}>
            <button type="button" aria-label={t('canvas.write.run')} disabled={!canSend} onClick={send}
              className={SEND}>
              {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <ArrowUp size={17} />}
            </button>
          </Tooltip>
        </div>
        {error ? <div className="mt-2 select-text text-[12px] leading-snug text-red-500">{error}</div> : null}
    </Composer>
  );
}

/** A cut's panel: what it puts on the timeline, and the button that does. */
export function CutPanel({ id, count }: { id: string; count: number }) {
  const t = useT();
  const board = useBoard();
  return (
    <NodeToolbar nodeId={id} isVisible={board.single === id && !board.readOnly} position={Position.Bottom} offset={14}>
      <div className={`nodrag nopan flex w-[min(420px,80vw)] items-center gap-3 p-3 ${CARD}`}>
        <span className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--cv-label)]">{count ? t('canvas.cut.how') : t('canvas.cut.waiting')}</span>
        <button type="button" disabled={!count} onClick={() => board.sendToFilm(id)}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--primary)] px-4 text-[13px] font-medium text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)] disabled:opacity-30">
          <Clapperboard size={14} />{t('canvas.cut.send')}
        </button>
      </div>
    </NodeToolbar>
  );
}
