/**
 * The assets drawer's library (in the app's panel, over the chat, its composer under it), laid out as an editor's
 * library is: the categories along the top — the media (the project's and Saved, the media pane as it was), the
 * skills an agent takes up (SkillsPane), the voices to speak a voice-over in, then OpenFilm's own sounds, music, text,
 * the captions a caption track is made with (CaptionsPane), stickers, filters, effects and transitions (lib/library) — and down the left the starred ones and the library's own,
 * its groups under it. What is shown is in
 * the accent color; a category's icon fills faintly too.
 *
 * A click picks a thing and tries it in the viewer. Hovering previews inside the library.
 * Enter or its "+" puts it in the film where the try showed it; a drag puts it where it is let go. A star keeps
 * it among the favorites, for every project.
 */
import React from 'react';
import { ChevronDown, ChevronsLeft, ChevronsRight, Plus, Search, Star, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import {
  BUILT_IN, TEXT_COMPONENT, askHere, builtInItem, prepareLibraryItem, isLibraryItemReady, libraryDragItem, libraryUrl, mayNeedFetch, nameOf, posterUrl, prepareTemplatePreview, previewUrl, templateExamplePath, templatePreviewUrl, toggleFavorite, waveUrl,
  useLibraryFavorites, useLibraryHere, useLibraryIndex, type HereState, type LibraryCategory, type LibraryItem,
} from '@/lib/library';
import { PromptPane } from './PromptPane';
import { clearResourceDrag, dragPicture, setResourceDragData } from '@/lib/resource-drag';
import { useLibraryVoices, type LibraryVoice, type VoiceAccess } from '@/lib/library-voices';
import { ADD_COLOR, FOOT_ROOM, HereButton, ROUND, SoundRow, usePlayer, type LibraryHover } from './AudioList';
import { AudioClipDialog, type AudioClipSource } from './audio/AudioClipDialog';
import { CaptionsPane, type CaptionsActions } from './CaptionsPane';
import { CategoryIcon, Empty } from './icons';
import { FEATURED, STARRED } from './VoicesPane';
import { ImportButton, SkillsPane, type SkillsLine } from './SkillsPane';
import { SourceBadge, SourceChips, sourcesIn, type Source } from './SourceChips';
import { TextStyleSample } from './TextStyleSample';
import { useSavedLooks } from '../CaptionPresets';
import { arrangedCategories } from '@/lib/library-categories';
import { PLAIN } from './OnPicture';
import { isClipMotion } from '@/lib/clip-presets';
import { useLibraryArrangement } from './arrangement';
import { AudioWorkbench, type AudioMade, type AudioWorkbenchInitial } from './audio/AudioWorkbench';
import { ChartTemplateList } from './chart/ChartTemplateList';
import type { AuditionSource } from '@/lib/audition-source';
import type { AudioPreviewItem } from './audio/AudioPreview';
import { MossImagePanel } from '../image/MossImagePanel';
import { SeedAudioPanel, type SeedAudioMade } from './seed-audio/SeedAudioPanel';
import type { SeedAudioInitial, SeedAudioPlacement, SeedAudioTimelineSource } from '@/lib/seed-audio';
import type { AudioJumpRequest } from '@/lib/audio-node/audio-jump';
import type { AudioOrigin } from '@/lib/audio-node/audio-node-meta';

type Category = 'media' | 'skill' | 'voice' | 'captions' | 'sfx' | 'image' | 'seed-audio' | 'prompt' | LibraryCategory;
/* OpenFilm's order (the person's own in Settings › Advanced, lib/library-categories): the media, the skills, then the
   templates, the most a film is made with at once. `image`, `music`, `sfx` and `voice` are the model workbenches; the
   library's own sounds (`sound`) are hidden in this build (HIDDEN_CATEGORIES), kept for old projects only */
export const CATEGORIES: Category[] = ['media', 'skill', 'prompt', 'template', 'captions', 'voice', 'image', 'sound', 'music', 'sfx', 'seed-audio', 'text', 'sticker', 'chart', 'filter', 'effect', 'transition'];

/** The side bar's starred line: a category's things the person starred ('' is all of it, else one of its groups). */
const FAVORITES = STARRED;

/* rows of a long list drawn at first, and more each time it is scrolled near its end */
const PAGE = 80;
const STICKER_PAGE = 32;
const HOVER_PREVIEW_MS = 280;

/* the text category's lines: a new line of words; the person's own (starred, presets); the library's looks (word art,
   `art:<group>` one of its groups) and its templates (`tpl:<group>`). Its motions are not here: they go on a line of
   words in the timeline, from the Text inspector */
/* a clip's motions (how it comes in, goes out, moves while shown) are not among the effects either: they are put on a
   clip from the inspector's Animation (ClipMotionSection); a camera move on a cut stays a transition */
const NEW_TEXT = 'new';
const PRESETS = 'presets';
const ART = 'art';
const TEMPLATES = 'tpl';
type TextSection = 'mine' | typeof ART | typeof TEMPLATES;
/* the sticker category's lines: the starred; the moving ones (`live:<group>` one of their groups); the still ones (the
   emoji, `still:<group>`) */
const LIVE = 'live';
const STILL = 'still';
type StickerSection = typeof LIVE | typeof STILL;
const stickerSectionOf = (line: string): StickerSection | null =>
  line === LIVE || line.startsWith(`${LIVE}:`) ? LIVE : line === STILL || line.startsWith(`${STILL}:`) ? STILL : null;
/** What a thing of the text category is to its lines: the new line, a look, a template, or none (a motion). */
const textKind = (item: LibraryItem): 'new' | typeof ART | typeof TEMPLATES | null =>
  item.id === TEXT_COMPONENT ? 'new' : item.kind === 'textstyle' ? ART : item.kind === 'page' ? TEMPLATES : null;
/** The section a line of the text category is under. */
const sectionOf = (line: string): TextSection | null =>
  line === FAVORITES || line === PRESETS ? 'mine' : line === ART || line.startsWith(`${ART}:`) ? ART : line === TEMPLATES || line.startsWith(`${TEMPLATES}:`) ? TEMPLATES : null;

/* the category shown, the line picked in each, and whether the library's own groups are folded, kept while the
   drawer closes and opens again; and the last skills request (`showSkills`) followed, so a drawer opened again later
   does not follow it twice */
const SHOWN = {
  cat: 'media' as Category, group: {} as Partial<Record<Category, string>>, folded: false, request: 0,
  /* the text category's sections opened, and which of the person's starred things are shown (looks or templates) */
  textOpen: { mine: false, art: true, tpl: false } as Record<TextSection, boolean>, starredText: ART as typeof ART | typeof TEMPLATES,
  /* the sticker category's sections opened */
  stickerOpen: { live: true, still: false } as Record<StickerSection, boolean>,
};
/* the line a category opens on the first time: a new line of words for the text, the moving stickers */
const firstLine = (cat: Category) => SHOWN.group[cat] ?? (cat === 'text' ? NEW_TEXT : cat === 'sticker' ? LIVE : '');

export interface LibraryActions {
  /** Enter or "+": a page or a sound at the playhead (a transition on the cut), a look on the clip. */
  add: (item: LibraryItem) => void;
  /** A click: tried in the viewer (null: no longer). */
  tryOut: (item: LibraryItem | null) => void;
  /** A file the project already has, put on the film at the playhead (the audio workbench's made pieces). */
  addFile?: (file: { path: string; name: string; kind?: 'audio' | 'image'; durationMs?: number; placement?: SeedAudioPlacement; origin?: AudioOrigin }) => void | Promise<boolean>;
}

/** The skills shown from outside the drawer (the app's chat): Discover, or one skill's page; `n` tells one request from the next. */
export type SkillsRequest = { name?: string; n: number };

/** A clip's menu asking for the music workbench: its mode and reference, and `n` to tell one request from the next. */
export type MusicWorkbenchRequest = AudioWorkbenchInitial & { n: number };

export function LibraryDrawer({ media, mediaScope, onMediaScope, mediaRequest, actions, tried, templateStatus, canPreviewVisual, audition, onAudition, dismissRef, onPreviewStart, onDownloadFailed, captions, onServices, projectId = null, projectFolder = null, showSkills, initial, audioJump, onMusicMade, onSeedAudioMade, seedAudioSources = [], under = 0, stacked = false, shown: isShown = true, initialCategory }: {
  media: React.ReactNode;
  /** the project's own media, or Saved */
  mediaScope: 'project' | 'saved';
  onMediaScope: (next: 'project' | 'saved') => void;
  mediaRequest?: number;
  actions: LibraryActions;
  tried?: string | null;
  templateStatus: Partial<Record<string, 'failed'>>;
  canPreviewVisual: boolean;
  audition: AuditionSource;
  onAudition: (id:string|null) => void;
  dismissRef: React.RefObject<() => boolean>;
  onPreviewStart: () => void;
  onDownloadFailed: () => void;
  /** where a caption track comes from: what is said, a file, or new */
  captions: CaptionsActions;
  /** words spoken in a voice of the library, put on the film at the playhead (VoicesPane): null, or why not */
  speak?: (voice: LibraryVoice, access: VoiceAccess, text: string) => Promise<string | null>;
  /** Settings › Services: where a voice's service is connected, or where a model is made ready ('local') */
  onServices: (card?: string) => void;
  /** the project shown, for its own skills */
  projectId?: string | null;
  /** the project's folder on this computer, where what a model of this computer generates goes into: nothing of that
      is offered without it */
  projectFolder?: string | null;
  showSkills?: SkillsRequest | null;
  /** a clip's menu asking for the music workbench (followed once, by its `n`) */
  initial?: MusicWorkbenchRequest | null;
  /** 时间线/音频页统一跳转到本抽屉唯一生成工作台并预填参数的请求（按 `n` 消费一次，不再弹第二套面板） */
  audioJump?: AudioJumpRequest | null;
  /** what a music run made, so a continuation can fill in behind its clip */
  onMusicMade?: (made: AudioMade) => void;
  /** what a Seed Audio run made, so the page can follow it up */
  onSeedAudioMade?: (made: SeedAudioMade) => void;
  /** video clips already on the timeline, offered as Seed Audio sources and backfill anchors */
  seedAudioSources?: readonly SeedAudioTimelineSource[];
  /** how much of its foot the app's composer floats over: the lists run on under it, their ends scrolled clear of it
      (--drawer-under) */
  under?: number;
  /** docked at the bottom (wide but low): the audio workbench lays out as one column instead of two short panes */
  stacked?: boolean;
  shown?: boolean;
  /** the category a page opens the library on (Audio opens its sounds); a later choice of the person stays theirs */
  initialCategory?: Category;
}) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex(true);
  const favorites = useLibraryFavorites();
  const voices = useLibraryVoices();
  /* the categories shown, in the person's order */
  const arranged = useLibraryArrangement();
  const categories = arrangedCategories(CATEGORIES, arranged).filter((c) => c.on).map((c) => c.id);
  const [shownCat, setCat] = React.useState<Category>(SHOWN.cat);
  React.useEffect(() => { if (initialCategory) setCat(initialCategory); }, [initialCategory]);
  /* one turned off while it was shown, or a category that is gone from the side bar: the media in its place */
  const cat: Category = categories.includes(shownCat) ? shownCat : 'media';
  const [group, setGroup] = React.useState<string>(firstLine(SHOWN.cat));
  const [textOpen, setTextOpen] = React.useState(SHOWN.textOpen);
  const [starredText, setStarredText] = React.useState(SHOWN.starredText);
  const [stickerOpen, setStickerOpen] = React.useState(SHOWN.stickerOpen);
  const [presets, , dropPreset] = useSavedLooks();
  const [folded, setFolded] = React.useState(SHOWN.folded);
  const [query, setQuery] = React.useState('');
  /* 音乐、音效、配音都是工作台：没有「本地库 / 云端」的另一半栏可切（数据与接口仍在，旧项目照常回放） */
  /* the skill whose page is shown in place of the skills' tiles */
  const [skillOpen, setSkillOpen] = React.useState<string | null>(null);
  /* the source the list is narrowed to (SourceChips), all of them by default */
  const [source, setSource] = React.useState<Source | ''>('');
  const [picked, setPicked] = React.useState<string | null>(null);
  /* the library sound being previewed: its part picked there is the part a drag carries */
  const [clip, setClip] = React.useState<AudioClipSource | null>(null);
  const intent = React.useRef(0);
  const tryOut = React.useRef(actions.tryOut);
  tryOut.current = actions.tryOut;
  const workbenchPlayer = usePlayer<AudioPreviewItem>(() => {});
  const workbenchToggle = React.useCallback((next: AudioPreviewItem, src?: string) => {
    onPreviewStart();
    workbenchPlayer.toggle(next, src ?? next.playUrl);
  }, [workbenchPlayer.toggle, onPreviewStart]);
  const workbenchControls = { ...workbenchPlayer, toggle: workbenchToggle };
  const currentId = isShown ? workbenchPlayer.item?.id ?? null : null;
  React.useLayoutEffect(() => { audition.publish(currentId ? workbenchControls : null); });
  React.useLayoutEffect(() => { onAudition(currentId); }, [currentId,onAudition]);
  React.useLayoutEffect(() => () => { audition.publish(null); onAudition(null); }, [audition,onAudition]);
  const [hoverVisual, setHoverVisual] = React.useState<string | null>(null);
  const hovering = React.useRef<{ id: string; timer: number } | null>(null);
  const stopHover = React.useCallback(() => {
    if (hovering.current) window.clearTimeout(hovering.current.timer);
    hovering.current = null;
    setHoverVisual(null);
  }, []);
  React.useEffect(() => {
    window.addEventListener('blur', stopHover);
    return () => { window.removeEventListener('blur', stopHover); if (hovering.current) window.clearTimeout(hovering.current.timer); hovering.current = null; };
  }, [stopHover]);
  const hoverProps = (id: string, start: () => void): LibraryHover => ({
    onPointerEnter: (e) => {
      if (!isShown || e.pointerType !== 'mouse' || e.buttons) return;
      stopHover();
      hovering.current = { id, timer: window.setTimeout(start, HOVER_PREVIEW_MS) };
    },
    onPointerLeave: () => { if (hovering.current?.id === id) stopHover(); },
  });
  const prepareCard = async (item: LibraryItem): Promise<boolean> => {
    if (item.kind !== 'group') return !mayNeedFetch(item) || isLibraryItemReady(item.id) || prepareLibraryItem(item.id);
    await prepareTemplatePreview(item);
    // An unavailable example still has its bundled preview. Insertion prepares its music separately.
    return true;
  };
  const hoverCard = (item: LibraryItem): LibraryHover => hoverProps(item.id, () => {
    const request = hovering.current;
    void prepareCard(item).then((ok) => {
      if (ok && hovering.current === request && !item.still && ['page', 'group', 'motion'].includes(item.kind)) setHoverVisual(item.id);
    });
  });
  const closePreview = React.useCallback(() => {
    intent.current += 1;
    stopHover();
    workbenchPlayer.close();
    setPicked(null);
    tryOut.current(null);
  }, [workbenchPlayer.close, stopHover]);
  React.useLayoutEffect(() => {
    dismissRef.current = () => {
      stopHover();
      if (!picked && !tried && !workbenchPlayer.item) return false;
      closePreview();
      return true;
    };
    return () => { dismissRef.current = () => false; };
  }, [dismissRef, closePreview, stopHover, picked, tried, workbenchPlayer.item]);
  const show = (next: Category) => { SHOWN.cat = next; setCat(next); setGroup(firstLine(next)); setQuery(''); setSource(''); setSkillOpen(null); closePreview(); };
  const pickGroup = (next: string) => { SHOWN.group[cat] = next; setGroup(next); setQuery(''); setSkillOpen(null); closePreview(); };
  /* a section of the text category opened or closed; opened, it shows its first line unless one of its lines is shown */
  const toggleText = (section: TextSection) => {
    const open = !textOpen[section];
    SHOWN.textOpen = { ...textOpen, [section]: open };
    setTextOpen(SHOWN.textOpen);
    if (open && sectionOf(group) !== section) pickGroup(section === 'mine' ? FAVORITES : section);
  };
  const showStarred = (kind: typeof ART | typeof TEMPLATES) => { SHOWN.starredText = kind; setStarredText(kind); };
  const toggleSticker = (section: StickerSection) => {
    const open = !stickerOpen[section];
    SHOWN.stickerOpen = { ...stickerOpen, [section]: open };
    setStickerOpen(SHOWN.stickerOpen);
    if (open && stickerSectionOf(group) !== section) pickGroup(section);
  };
  /* a request from outside: the skills, on Discover or on one's page (followed once, by its `n`) */
  React.useEffect(() => {
    if (!showSkills || showSkills.n === SHOWN.request) return;
    SHOWN.request = showSkills.n;
    if (cat !== 'skill') show('skill');
    if (!showSkills.name) { SHOWN.group.skill = 'discover'; setGroup('discover'); }
    setSkillOpen(showSkills.name ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSkills?.n]);
  React.useEffect(() => {
    if (mediaRequest != null && cat !== 'media') show('media');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaRequest]);
  /* a clip's menu asked for the music workbench: opened once by its `n`, and the initial kept only until the workbench
     has taken it — a drawer closed and opened again does not apply the same request twice */
  const startSeen = React.useRef(0);
  const [workbenchStart, setWorkbenchStart] = React.useState<AudioWorkbenchInitial | null>(null);
  React.useEffect(() => {
    if (!initial || initial.n === startSeen.current) return;
    startSeen.current = initial.n;
    const { domain, mode, source, sourceName, stylePrompt } = initial;
    setWorkbenchStart({ domain, mode, source, ...(sourceName ? { sourceName } : {}), ...(stylePrompt ? { stylePrompt } : {}) });
    if (cat !== 'music') show('music');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.n]);
  React.useEffect(() => {
    if (workbenchStart && cat === 'music') setWorkbenchStart(null);
  }, [workbenchStart, cat]);
  /* 外部音频入口合一：按 `n` 跳到唯一工作台并把预填参数交给它，子面板 effect 先消费完这里再清掉 */
  const audioStartSeen = React.useRef(0);
  const [audioStart, setAudioStart] = React.useState<AudioJumpRequest | null>(null);
  React.useEffect(() => {
    if (!audioJump || audioJump.n === audioStartSeen.current) return;
    audioStartSeen.current = audioJump.n;
    setAudioStart(audioJump);
    if (cat !== audioJump.target) show(audioJump.target);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioJump?.n]);
  React.useEffect(() => {
    if (audioStart && cat === audioStart.target) setAudioStart(null);
  }, [audioStart, cat]);
  const audioPrefill = audioStart && (audioStart.prompt != null || audioStart.voiceId != null)
    ? { prompt: audioStart.prompt ?? '', n: audioStart.n, ...(audioStart.voiceId ? { voiceId: audioStart.voiceId } : {}) }
    : undefined;
  const seedAudioInitial: SeedAudioInitial | undefined = audioStart?.target === 'seed-audio'
    ? {
      mode: audioStart.seedMode ?? 'text',
      ...(audioStart.prompt != null ? { text: audioStart.prompt } : {}),
      ...(audioStart.video ? { video: audioStart.video } : {}),
      ...(audioStart.videoUrl ? { videoUrl: audioStart.videoUrl } : {}),
      ...(audioStart.refAudio ? { refAudio: audioStart.refAudio } : {}),
      ...(audioStart.targetLanguage ? { targetLanguage: audioStart.targetLanguage } : {}),
      n: audioStart.n,
    }
    : undefined;
  const fold = () => { SHOWN.folded = !folded; setFolded(!folded); };
  const bar = useSideways();
  const [rail, setRail] = React.useState(railWidth);
  /* the drawer closed: what was tried goes with it */
  React.useEffect(() => () => { intent.current += 1; tryOut.current(null); }, []);
  React.useLayoutEffect(() => { if (!isShown) closePreview(); }, [isShown, closePreview]);

  /* the skills' line: one of the installed (Installed alone, as kept before, is all of them), else Discover */
  /* the skills: Discover (first opened), else the installed (any line of them kept before is that now) */
  /* Installed first opened */
  const skillLine: SkillsLine = group === 'discover' ? 'discover' : group === FAVORITES ? 'favorites' : 'installed';
  const q = query.trim().toLowerCase();
  /* the groups all of whose things are stills (the emoji's) */
  const stillGroups = React.useMemo(() => {
    const moving = new Set<string>();
    const seen = new Set<string>();
    for (const item of index?.items ?? []) {
      if (item.cat !== cat || !item.group) continue;
      seen.add(item.group);
      if (!item.still) moving.add(item.group);
    }
    return new Set([...seen].filter((g) => !moving.has(g)));
  }, [index, cat]);
  const stillGroup = (id: string) => stillGroups.has(id);
  /* the groups that hold only a clip's motions (In, Out, Loop): not lines here */
  const clipMotionGroups = React.useMemo(() => {
    const other = new Set<string>();
    const seen = new Set<string>();
    for (const item of index?.items ?? []) {
      if (item.cat !== cat || !item.group) continue;
      seen.add(item.group);
      if (!isClipMotion(item)) other.add(item.group);
    }
    return new Set([...seen].filter((g) => !other.has(g)));
  }, [index, cat]);
  const shown = React.useMemo(() => {
    const [section, of] = group.split(':');
    const starred = group === FAVORITES ? new Set(favorites) : null;
    return (index?.items ?? []).filter((item) => {
      if (item.cat !== cat || isClipMotion(item)) return false;
      const text = cat === 'text' ? textKind(item) : null;
      if (cat === 'text' && !text) return false;
      if (q) return Object.values(item.name).some((n) => n?.toLowerCase().includes(q)) || item.tags?.some((tag) => tag.toLowerCase().includes(q));
      if (starred) return starred.has(item.id) && (cat !== 'text' || text === starredText);
      if (cat === 'text') return text === section && (!of || item.group === of);
      if (cat === 'sticker') return (section === STILL || section === LIVE) && (section === STILL) === Boolean(item.still) && (!of || item.group === of);
      return !group || item.group === group;
    }).sort((a, b) => Number(Boolean(a.still)) - Number(Boolean(b.still)));
  }, [index, cat, q, group, starredText, favorites]);
  const sources = React.useMemo(() => sourcesIn(shown.map(sourceOf)), [shown]);
  const items = React.useMemo(() => source && sources.includes(source) ? shown.filter((item) => sourceOf(item) === source) : shown, [source, sources, shown]);
  const presetItems = React.useMemo(() => presets.map((p, i): LibraryItem => ({
    id: `presets/${p.id}`, cat: 'text', group: PRESETS, kind: 'textstyle',
    name: { en: t('assetDrawer.textPreset').replace('{n}', String(i + 1)) }, vars: p.vars,
  })), [presets, t]);
  const pickedItem = picked ? index?.items.find((i) => i.id === picked) ?? presetItems.find((i) => i.id === picked) : null;
  /* what of it still needs fetching (a sound, a piece of music, a template's music): its download shown first, then "+" */
  const hereOf = useLibraryHere();
  const cardHere = (item: LibraryItem): HereState => {
    const asset = hereOf(item.id);
    if (item.kind !== 'group') return asset;
    const example = hereOf(templateExamplePath(item));
    if (asset === 'fetching' || example === 'fetching') return 'fetching';
    return templateStatus[item.id] ?? (example === 'missing' ? 'missing' : 'here');
  };
  const pick = (item: LibraryItem) => {
    if (item.kind === 'sound') {
      setPicked(item.id);
      onPreviewStart();
      return;
    }
    if (!canPreviewVisual) { setPicked(item.id); return; }
    const state = cardHere(item);
    if (picked === item.id && state === 'fetching') return;
    if (tried === item.id && item.cat !== 'transition' && state !== 'failed') { closePreview(); return; }
    const round = ++intent.current;
    setPicked(item.id);
    onPreviewStart();
    if (item.kind !== 'group' && (!mayNeedFetch(item) || isLibraryItemReady(item.id))) { tryOut.current(item); return; }
    tryOut.current(null);
    void prepareCard(item).then((ok) => {
      if (round !== intent.current) return;
      if (ok) tryOut.current(item);
      else onDownloadFailed();
    });
  };
  /* prepare any required assets before adding */
  const addWhenHere = (it: LibraryItem) => {
    closePreview();
    if (!mayNeedFetch(it) || isLibraryItemReady(it.id)) { actions.add(it); return; }
    void prepareLibraryItem(it.id).then((ok) => { if (ok) actions.add(it); else onDownloadFailed(); });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' && workbenchPlayer.item) {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, [contenteditable=true], [role="dialog"]')
        || document.querySelector('[role="menu"], [role="listbox"], [data-popover-panel]')) return;
      e.preventDefault();
      e.stopPropagation();
      closePreview();
      return;
    }
    if ((e.target as HTMLElement).closest('input, button, [role="slider"]') || !pickedItem) return;
    if (e.key === 'Escape') { e.preventDefault(); closePreview(); }
    if (e.key === 'Enter') { e.preventDefault(); addWhenHere(pickedItem); }
  };

  /* the library's own lines under its fold: all of it, then its groups (a voice's: the services) */
  const own = cat === 'voice'
    ? (voices?.providers ?? []).map((s) => ({ id: s.id, name: s.name }))
    : (index?.groups[cat as LibraryCategory] ?? []).filter((g) => !clipMotionGroups.has(g.id)).map((g) => ({ id: g.id, name: nameOf(g.name, lang) }))
      /* the groups of what moves first, those of stills (the emoji's) after them */
      .sort((a, b) => Number(stillGroup(a.id)) - Number(stillGroup(b.id)));
  /* the text category's groups, under Word art or Templates by what they hold */
  const textGroups = React.useMemo(() => {
    const of = { [ART]: new Set<string>(), [TEMPLATES]: new Set<string>() };
    for (const item of index?.items ?? []) {
      const kind = item.cat === 'text' ? textKind(item) : null;
      if (kind === ART || kind === TEMPLATES) of[kind].add(item.group);
    }
    const named = (ids: Set<string>) => (index?.groups.text ?? []).filter((g) => ids.has(g.id)).map((g) => ({ id: g.id, name: nameOf(g.name, lang) }));
    return { [ART]: named(of[ART]), [TEMPLATES]: named(of[TEMPLATES]) };
  }, [index, lang]);
  const textSection = (section: typeof ART | typeof TEMPLATES, label: string) => {
    const inIt = sectionOf(group) === section && !q;
    return (
      <>
        <SideBox on={inIt && !textOpen[section]} holds={inIt && textOpen[section]} open={textOpen[section]} onClick={() => toggleText(section)}>{label}</SideBox>
        {textOpen[section] ? (
          <div className="flex flex-col pb-1">
            <SideLine on={group === section && !q} onClick={() => pickGroup(section)}>{t('assetDrawer.all')}</SideLine>
            {textGroups[section].map((g) => <SideLine key={g.id} on={group === `${section}:${g.id}` && !q} onClick={() => pickGroup(`${section}:${g.id}`)}>{g.name}</SideLine>)}
          </div>
        ) : null}
      </>
    );
  };
  const stickerSection = (section: StickerSection, label: string) => {
    const inIt = stickerSectionOf(group) === section && !q;
    const groups = own.filter((g) => stillGroup(g.id) === (section === STILL));
    return (
      <>
        <SideBox on={inIt && !stickerOpen[section]} holds={inIt && stickerOpen[section]} open={stickerOpen[section]} onClick={() => toggleSticker(section)}>{label}</SideBox>
        {stickerOpen[section] ? (
          <div className="flex flex-col pb-1">
            <SideLine on={group === section && !q} onClick={() => pickGroup(section)}>{t('assetDrawer.all')}</SideLine>
            {groups.map((g) => <SideLine key={g.id} on={group === `${section}:${g.id}` && !q} onClick={() => pickGroup(`${section}:${g.id}`)}>{g.name}</SideLine>)}
          </div>
        ) : null}
      </>
    );
  };
  /* square cards for the looks (and the person's), wide ones for the templates */
  const textSquare = cat === 'text' && (sectionOf(group) === ART || group === PRESETS || group === NEW_TEXT || (group === FAVORITES && starredText === ART));
  const groupName = (id: string) => own.find((g) => g.id === id)?.name ?? '';
  const dragProps = (item: LibraryItem) => ({ onDragStart: dragOf(item, nameOf(item.name, lang)), onDragEnd: () => clearResourceDrag() });
  /* a click on a piece of music opens it as the preview (its waveform, the part to put in); a drag still carries the
     whole of it, as the card always did */
  const openClip = (item: LibraryItem) => {
    const base = libraryDragItem(item, nameOf(item.name, lang));
    if (!base) return;
    setPicked(item.id);
    setClip({
      name: nameOf(item.name, lang),
      playUrl: libraryUrl(item.id),
      waveImageUrl: waveUrl(item),
      ...(item.durationMs ? { durationMs: item.durationMs } : {}),
      dragBase: base,
    });
  };
  /* a piece of music made here, by a model of this computer (or a picture made by MOSS-Image) */
  const addMade = (path: string, durationMs?: number, placement?: SeedAudioPlacement, origin?: AudioOrigin) => {
    const name = path.split('/').pop() ?? path;
    const kind = /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name) ? 'image' as const : 'audio' as const;
    return actions.addFile?.({ path, name, kind, durationMs, placement, ...(origin ? { origin } : {}) });
  };
  const addWorkbenchMade = (path: string, durationMs?: number, origin?: AudioOrigin) => addMade(path, durationMs, undefined, origin);
  /* a long list (thousands of sounds) is drawn a page at a time, from its top again when what it lists changes */
  const pageSize = cat === 'sticker' ? STICKER_PAGE : PAGE;
  const pageKey = JSON.stringify([cat, group, query, source]);
  const [page, setPage] = React.useState({ key: pageKey, count: pageSize });
  const drawn = page.key === pageKey ? page.count : pageSize;
  const list = React.useRef<HTMLDivElement>(null);
  const nextPage = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setPage((prior) => prior.key === pageKey ? prior : { key: pageKey, count: pageSize });
  }, [pageKey, pageSize]);
  React.useEffect(() => {
    if (!isShown || drawn >= items.length || !list.current || !nextPage.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect();
        setPage({ key: pageKey, count: drawn + pageSize });
      }
    }, { root: list.current, rootMargin: `0px 0px ${cat === 'sticker' ? 120 : 600}px` });
    observer.observe(nextPage.current);
    return () => observer.disconnect();
  }, [isShown, cat, drawn, items.length, pageKey, pageSize]);
  React.useEffect(() => {
    if (!isShown) return;
    const visible = items.slice(0, drawn);
    askHere([...visible.filter(mayNeedFetch).map((i) => i.id),
      ...visible.filter((i) => i.kind === 'group').map(templateExamplePath)]);
  }, [isShown, items, drawn]);

  /* the bars and the library's things are the app's panel's (data-studio-host-panel): a press there keeps what is
     picked on the timeline and the picture, which a look or a transition goes on */
  return (
    /* a drag let go back in the drawer ends at once (lib/resource-drag) */
    <div className="flex h-full min-h-0 min-w-0 flex-col outline-none" tabIndex={-1} onKeyDown={onKey} onPointerDownCapture={stopHover} onDragStartCapture={stopHover} data-drag-home="" data-studio-library=""
      style={{ '--drawer-under': `${under}px` } as React.CSSProperties}>
      {/* the categories, as high as the inspector's tabs beside it (40 px) so their lines meet; they keep their own
          spacing however wide the panel is, and more than fit scroll sideways (a wheel too), fading at the edge while
          the line under them runs whole; a button at the end takes them to their last (») and back to their first («),
          for a mouse without a sideways wheel */}
      <div className="flex h-10 shrink-0 border-b border-[var(--border)] bg-[var(--bg-panel)]" data-studio-host-panel="">
        <nav
          ref={bar.ref}
          onScroll={bar.read}
          onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}
          className={`flex h-full min-w-0 flex-1 overflow-x-auto px-1 [scrollbar-width:none] ${bar.end ? '' : '[mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)]'}`}
        >
          {categories.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => show(id)}
              aria-pressed={cat === id}
              className={`relative my-1 flex min-w-[46px] shrink-0 flex-col items-center justify-center gap-px whitespace-nowrap rounded-md px-2 text-[10.5px] leading-[13px] ${cat === id ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--text)] hover:text-[var(--accent)]'}`}
            >
              {/* the one shown: its icon and name in the accent, nothing else */}
              <CategoryIcon id={id} on={cat === id} size={18} />
              {t(`assetDrawer.cat_${id}`)}
            </button>
          ))}
        </nav>
        {bar.over ? (
          <button type="button" onClick={bar.toggle} title={t(bar.end ? 'assetDrawer.catsStart' : 'assetDrawer.catsMore')}
            aria-label={t(bar.end ? 'assetDrawer.catsStart' : 'assetDrawer.catsMore')}
            className="grid w-8 shrink-0 place-items-center text-[var(--text-muted)] hover:text-[var(--text)]">
            {bar.end ? <ChevronsLeft size={16} /> : <ChevronsRight size={16} />}
          </button>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1">
        {/* as wide as the person dragged its edge (RAIL), kept for next time; a category with a rail of its own (the
            person's own sounds) takes the whole width */}
        {/* the workbenches bring their own rails (or none): no second rail */}
        {cat === 'music' || cat === 'sfx' || cat === 'voice' || cat === 'image' || cat === 'seed-audio' ? null : <div className="relative flex shrink-0" style={{ width: rail }}>
          <RailEdge width={rail} onWidth={setRail} />
          <nav data-studio-host-panel="" className="flex min-w-0 flex-1 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-2 pb-[calc(var(--drawer-under,0px)+10px)] pt-2.5">
            {cat === 'media' ? (
              <>
                {/* what the person brought into this project (what it took from the library stays in its category),
                    then Saved */}
                <SideBox on={mediaScope === 'project'} onClick={() => onMediaScope('project')}>{t('assetDrawer.mediaImport')}</SideBox>
                <SideBox on={mediaScope === 'saved'} onClick={() => onMediaScope('saved')}>{t('assetDrawer.favorites')}</SideBox>
              </>
            ) : cat === 'skill' ? (
              <>
                {/* Installed first opened, in parts by whose they are (SkillsPane); the starred; Discover, OpenFilm's to take up */}
                <SideBox on={skillLine === 'installed'} onClick={() => pickGroup('installed')}>{t('assetDrawer.skillsInstalled')}</SideBox>
                <SideBox on={skillLine === 'favorites'} onClick={() => pickGroup(FAVORITES)}>{t('assetDrawer.favorites')}</SideBox>
                <SideBox on={skillLine === 'discover'} onClick={() => pickGroup('discover')}>{t('assetDrawer.skillsDiscover')}</SideBox>
              </>
            ) : cat === 'text' ? (
              <>
                {/* a new line of words; the person's own; the library's looks and its templates */}
                <SideBox on={group === NEW_TEXT && !q} onClick={() => pickGroup(NEW_TEXT)}>{t('assetDrawer.textNew')}</SideBox>
                <SideBox on={sectionOf(group) === 'mine' && !textOpen.mine && !q} holds={sectionOf(group) === 'mine' && textOpen.mine && !q} open={textOpen.mine} onClick={() => toggleText('mine')}>
                  {t('assetDrawer.textMine')}
                </SideBox>
                {textOpen.mine ? (
                  <div className="flex flex-col pb-1">
                    <SideLine on={group === FAVORITES && !q} onClick={() => pickGroup(FAVORITES)}>{t('assetDrawer.favorites')}</SideLine>
                    <SideLine on={group === PRESETS && !q} onClick={() => pickGroup(PRESETS)}>{t('assetDrawer.textPresets')}</SideLine>
                  </div>
                ) : null}
                {textSection(ART, t('assetDrawer.textArt'))}
                {textSection(TEMPLATES, t('assetDrawer.textTemplates'))}
              </>
            ) : cat === 'sticker' ? (
              <>
                {/* the starred; the moving stickers; the still ones (the emoji) */}
                <SideBox on={group === FAVORITES && !q} onClick={() => pickGroup(FAVORITES)}>{t('assetDrawer.favorites')}</SideBox>
                {stickerSection(LIVE, t('assetDrawer.stickersLive'))}
                {stickerSection(STILL, t('assetDrawer.stickersStill'))}
              </>
            ) : cat === 'captions' ? (
              <>
                {/* caption tracks made here; their look is the caption inspector's */}
                <SideBox on onClick={() => pickGroup('')}>{t('assetDrawer.captionsNewLine')}</SideBox>
              </>
            ) : cat === 'prompt' ? (
              <>
                {/* the person's own prompts: they are theirs, the same for every project */}
                <SideBox on onClick={() => pickGroup('')}>{t('ai.prompts.all')}</SideBox>
              </>
            ) : (
              <>
                <SideBox on={group === FAVORITES && !q} onClick={() => pickGroup(FAVORITES)}>{t('assetDrawer.favorites')}</SideBox>
                <SideBox on={group !== FAVORITES && group !== FEATURED && folded && !q} holds={group !== FAVORITES && group !== FEATURED && !folded && !q} open={!folded} onClick={fold}>
                  {t('assetDrawer.library')}
                </SideBox>
                {folded ? null : (
                  <div className="flex flex-col pb-1">
                    <SideLine on={!group && !q} onClick={() => pickGroup('')}>{t('assetDrawer.all')}</SideLine>
                    {own.map((g) => <SideLine key={g.id} on={group === g.id && !q} onClick={() => pickGroup(g.id)}>{g.name}</SideLine>)}
                  </div>
                )}
              </>
            )}
          </nav>
        </div>}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-studio-host-panel={cat === 'media' ? undefined : ''}>
          {cat === 'media' ? media
            /* 图片、音乐、音效、配音都是工作台：没有另一半栏 */
            : cat === 'image' ? <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[calc(var(--drawer-under,0px)+12px)] pt-2.5"><MossImagePanel folder={projectFolder} projectId={projectId} onAdd={(path) => addMade(path)} onOpenSettings={() => onServices('local')} /></div>
            : cat === 'seed-audio' ? <SeedAudioPanel folder={projectFolder} projectId={projectId} onAdd={addMade} onMade={onSeedAudioMade} onOpenSettings={onServices} stacked={stacked} timelineSources={seedAudioSources} initial={seedAudioInitial} />
            : cat === 'music' ? <AudioWorkbench domain="music" audioPlayer={workbenchControls} folder={projectFolder} projectId={projectId} onAdd={addWorkbenchMade} onMade={onMusicMade} initial={workbenchStart ?? undefined} prefill={audioPrefill} onOpenSettings={() => onServices('local')} stacked={stacked} />
            : cat === 'sfx' ? <AudioWorkbench domain="sfx" audioPlayer={workbenchControls} folder={projectFolder} projectId={projectId} onAdd={addWorkbenchMade} prefill={audioPrefill} onOpenSettings={() => onServices('local')} stacked={stacked} />
            : cat === 'voice' ? <AudioWorkbench domain="tts" audioPlayer={workbenchControls} folder={projectFolder} projectId={projectId} onAdd={addWorkbenchMade} prefill={audioPrefill} onOpenSettings={() => onServices('local')} stacked={stacked} />
            : cat === 'captions' ? <CaptionsPane actions={captions} />
            /* 提示词是这个人自己留着的，全局一份：搜索 / 新建 / 编辑 / 复制 / 删除 / 收藏 */
            : cat === 'prompt' ? <PromptPane /> : (
            <>
              {/* a skill's page has its own way back instead */}
              <div className="flex gap-2 px-3 pb-2 pt-2.5" hidden={cat === 'skill' && skillOpen != null}>
                <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
                  <Search size={14} />
                  <input
                    value={query}
                    onChange={(e) => { stopHover(); setQuery(e.target.value); }}
                    placeholder={t('assetDrawer.search').replace('{what}', t(`assetDrawer.cat_${cat}`))}
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
                  />
                </label>
                {/* the person's own skills come in here, the app's way (a link or a folder) */}
                {cat === 'skill' && skillLine === 'installed' && studioHost?.skills?.add ? <ImportButton onClick={studioHost.skills.add} /> : null}
              </div>
              {/* the transitions have no community chips: their community things are not sent for any more */}
              {cat !== 'skill' && !(cat === 'text' && (group === NEW_TEXT || group === PRESETS)) ? (
                <SourceChips sources={cat === 'transition' ? sources.filter((s) => s !== 'community') : sources} value={source} onChange={setSource} />
              ) : null}
              {/* the starred things of the text category: its looks, or its templates */}
              {cat === 'text' && group === FAVORITES && !q ? (
                <div className="flex gap-1.5 px-3 pb-2">
                  {([ART, TEMPLATES] as const).map((kind) => (
                    <button key={kind} type="button" aria-pressed={starredText === kind} onClick={() => showStarred(kind)}
                      className={`h-7 rounded-full px-3 text-[12px] font-medium ${starredText === kind ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
                      {t(kind === ART ? 'assetDrawer.textStarredArt' : 'assetDrawer.textStarredTemplates')}
                    </button>
                  ))}
                </div>
              ) : null}
              {cat === 'skill' ? <SkillsPane line={skillLine} query={query} projectId={projectId} opened={skillOpen} onOpen={setSkillOpen} onDiscover={() => pickGroup('discover')} />
                : (
              <>
              {/* a click on nothing lets the picked thing go */}
              <div
                ref={list}
                className={`min-h-0 flex-1 overflow-y-auto px-3 pt-0.5 ${FOOT_ROOM}`}
                onClick={(e) => { if (e.target === e.currentTarget) closePreview(); }}
              >
                {cat === 'text' && group === PRESETS && !q ? (
                  presets.length ? (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-x-2.5 gap-y-3">
                      {presetItems.map((item) => <PresetCard key={item.id} item={item} lang={lang} picked={picked === item.id}
                        onPick={() => pick(item)} onAdd={() => addWhenHere(item)} onDrop={() => dropPreset(item.id.slice('presets/'.length))} />)}
                    </div>
                  ) : <Empty icon="star" text={t('assetDrawer.textNoPresets')} />
                ) : !items.length ? (
                  q ? <Empty icon="search" text={t('assetDrawer.nothing').replace('{q}', query.trim())} />
                    : cat === 'text' && group === FAVORITES ? <Empty icon="star" text={t('assetDrawer.noFavorites')}
                      action={t(starredText === ART ? 'assetDrawer.textGoArt' : 'assetDrawer.textGoTemplates')} onAction={() => { if (!textOpen[starredText]) toggleText(starredText); else pickGroup(starredText); }} />
                    : group === FAVORITES ? <Empty icon="star" text={t('assetDrawer.noFavorites')} action={t('assetDrawer.seeAll')} onAction={() => pickGroup('')} /> : null
                ) : cat === 'sound' ? (
                  /* the library's own sounds: a row each, its waveform under it; a click opens the part picker */
                  <div className="flex flex-col gap-0.5">
                    {items.slice(0, drawn).map((it) => (
                      <SoundRow key={it.id} item={it} name={nameOf(it.name, lang)} group={groupName(it.group)} picked={picked === it.id}
                        kept={favorites.includes(it.id)} addTip={addTip(it, t)} onPreview={() => openClip(it)}
                        onRetry={() => void prepareLibraryItem(it.id).then((ready) => { if (ready) openClip(it); else onDownloadFailed(); })}
                        onAdd={() => addWhenHere(it)} drag={dragProps(it)} here={hereOf(it.id)} />
                    ))}
                  </div>
                ) : cat === 'chart' ? (
                  /* the data charts: their templates, drawn here (the cards show what the clip will draw; the
                     runtime page draws it on the stage), a drag or "+" like any library page */
                  <ChartTemplateList
                    namesOf={(id) => nameOf(builtInItem(`${BUILT_IN}/${id}`)?.name ?? { en: id.split('/').pop() ?? id }, lang)}
                    onPick={(id) => { const item = builtInItem(`${BUILT_IN}/${id}`); if (item) pick(item); }}
                    onAdd={(id) => { const item = builtInItem(`${BUILT_IN}/${id}`); if (item) addWhenHere(item); }}
                    onDragStart={(id, e) => {
                      const item = builtInItem(`${BUILT_IN}/${id}`);
                      if (!item) return;
                      const drag = libraryDragItem(item, nameOf(item.name, lang));
                      if (drag) { setResourceDragData(e.dataTransfer, drag); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; }
                    }}
                    onDragEnd={() => clearResourceDrag()}
                  />
                ) : (
                  <div className={`grid gap-x-2.5 gap-y-3 ${cat === 'sticker' ? 'grid-cols-[repeat(auto-fill,minmax(104px,1fr))]' : cat === 'template' ? 'grid-cols-[repeat(auto-fill,minmax(150px,1fr))]' : textSquare || ON_FILM.has(cat) ? 'grid-cols-[repeat(auto-fill,minmax(84px,1fr))]' : cat === 'text' ? 'grid-cols-[repeat(auto-fill,minmax(120px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]'}`}>
                    {/* a page at a time as it is scrolled, as the sounds are (the emoji alone are some 1,600) */}
                    {items.slice(0, drawn).map((it) => (
                      <Card key={it.id} item={it} lang={lang} picked={picked === it.id} kept={favorites.includes(it.id)}
                        /* a template as wide as its film (16:9, two a row: its places, length and buttons side by side) */
                        square={cat === 'sticker' || textSquare || (ON_FILM.has(cat) && cat !== 'template')}
                        here={cardHere(it)} hover={hoverCard(it)} previewing={hoverVisual === it.id}
                        onPick={() => pick(it)} onAdd={() => addWhenHere(it)} />
                    ))}
                  </div>
                )}
                {drawn < items.length ? <div ref={nextPage} className="h-px" aria-hidden /> : null}
              </div>
              </>
              )}
            </>
          )}
        </div>
      </div>
      <AudioClipDialog source={clip} onClose={() => setClip(null)} />
    </div>
  );
}

/** How wide the side bar may be dragged, and where its width is kept on this computer. */
const RAIL = { min: 88, max: 220, start: 112, key: 'openfilm.library.rail' };
const clampRail = (w: number) => Math.round(Math.min(RAIL.max, Math.max(RAIL.min, w)));
function railWidth(): number {
  try { const w = Number(localStorage.getItem(RAIL.key)); return w ? clampRail(w) : RAIL.start; } catch { return RAIL.start; }
}

/** The side bar's right edge: dragged (or arrowed) to make it wider or narrower, within RAIL. */
function RailEdge({ width, onWidth }: { width: number; onWidth: (w: number) => void }) {
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  const keep = (w: number) => { try { localStorage.setItem(RAIL.key, String(w)); } catch { /* kept for this time only */ } };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={RAIL.min}
      aria-valuemax={RAIL.max}
      aria-valuenow={width}
      tabIndex={0}
      data-studio-host-panel=""
      className="absolute inset-y-0 -right-[4px] z-10 w-[7px] cursor-col-resize outline-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width };
        document.body.style.cursor = 'col-resize';
      }}
      onPointerMove={(e) => { if (drag.current) onWidth(clampRail(drag.current.width + e.clientX - drag.current.x)); }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        const w = clampRail(drag.current.width + e.clientX - drag.current.x);
        drag.current = null;
        document.body.style.cursor = '';
        onWidth(w);
        keep(w);
      }}
      onPointerCancel={() => { drag.current = null; document.body.style.cursor = ''; }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const w = clampRail(width + (e.key === 'ArrowRight' ? 12 : -12));
        onWidth(w);
        keep(w);
      }}
    />
  );
}

/** A line of the side bar of its own (the starred, the library's own, the media's two): a box. `open`: it folds the lines under it. */
function SideBox({ on, holds = false, open, onClick, children }: {
  on: boolean;
  /** a heading whose line under it is the one shown (it is open): in the accent too */
  holds?: boolean;
  open?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={open === undefined ? on : undefined}
      aria-expanded={open}
      title={typeof children === 'string' ? children : undefined}
      /* each a box on its own grey; the one shown, or the heading whose line is, in the accent */
      className={`flex h-8 shrink-0 items-center justify-between gap-1 rounded-md bg-[var(--bg-field)] px-2.5 text-left text-[12px] font-semibold hover:bg-[var(--bg-pressed)] ${on || holds ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}
    >
      <span className="truncate whitespace-nowrap">{children}</span>
      {open === undefined ? null : <ChevronDown size={13} className={`shrink-0 transition-transform ${on || holds ? 'text-[var(--accent)]' : 'text-[var(--text)]'} ${open ? 'rotate-180' : ''}`} />}
    </button>
  );
}

/** A line under the library's own: all of it, or a group. */
function SideLine({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={typeof children === 'string' ? children : undefined}
      /* the one shown in the accent, no fill */
      className={`truncate whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-[12px] ${on ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--text)] hover:text-[var(--accent)]'}`}
    >
      {children}
    </button>
  );
}

/** Where its "+" puts it, said in its tooltip. */
function addTip(item: LibraryItem, t: (path: string) => string): string {
  return t(item.cat === 'transition' ? 'assetDrawer.addCut' : item.kind === 'look' || item.kind === 'motion' ? 'assetDrawer.addLook' : 'assetDrawer.addPlayhead');
}

/** What a drag of `item` carries to the timeline (or the chat). */
function dragOf(item: LibraryItem, name: string) {
  const drag = libraryDragItem(item, name);
  return drag ? (e: React.DragEvent) => { setResourceDragData(e.dataTransfer, drag); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; } : undefined;
}

/**
 * A look the person saved (in the Text inspector's word art, or a caption's): drawn as it is; a drag or "+"
 * puts a new line of words in it (`onAdd` with it as a text style), "×" lets it go.
 */
function PresetCard({ item, lang, picked, onPick, onAdd, onDrop }: {
  item: LibraryItem; lang: ReturnType<typeof useLanguage>; picked: boolean;
  onPick: () => void; onAdd: () => void; onDrop: () => void;
}) {
  const t = useT();
  const { vars } = item;
  const name = nameOf(item.name, lang);
  const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
  const drag = text ? libraryDragItem(text, name) : null;
  return (
    <div className="group relative min-w-0 cursor-default select-none" aria-label={name} data-library-card={item.id} draggable={Boolean(drag)}
      onDragStart={drag ? (e) => { setResourceDragData(e.dataTransfer, { ...drag, vars }); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; } : undefined}
      onDragEnd={() => clearResourceDrag()} onClick={(e) => { if (e.detail < 2) onPick(); }}>
      <div className={`relative aspect-square overflow-hidden rounded-md ${picked ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-transparent group-hover:ring-[var(--text-faint)]'}`}>
        <TextStyleSample vars={vars} lang={lang} />
        <span className="absolute bottom-1 right-1 flex items-center gap-1">
          <button type="button" aria-label={t('assetDrawer.textDropPreset')} onClick={(e) => { e.stopPropagation(); onDrop(); }}
            className={`${ROUND} hidden bg-black/55 text-white group-hover:grid`}><X size={11} strokeWidth={2.6} /></button>
          <AddButton item={item} onAdd={onAdd} className={`${ROUND} ${ADD_COLOR} ${picked ? 'grid' : 'hidden group-hover:grid'}`} />
        </span>
      </div>
      <div className="mt-1.5 truncate px-0.5 text-[11.5px] text-[var(--text-muted)] group-hover:text-[var(--text)]">{name}</div>
    </div>
  );
}

function StarButton({ item, kept, className }: { item: LibraryItem; kept: boolean; className: string }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star')}
      aria-pressed={kept}
      onClick={(e) => { e.stopPropagation(); toggleFavorite(item.id); }}

      className={className}
    >
      {/* hollow until starred, then filled in the star's own color */}
      <Star size={11} fill={kept ? 'currentColor' : 'none'} strokeWidth={kept ? 0 : 2.2} />
    </button>
  );
}


function AddButton({ item, onAdd, className }: { item: LibraryItem; onAdd: () => void; className: string }) {
  const t = useT();
  return (
    <button type="button" aria-label={addTip(item, t)} onClick={(e) => { e.stopPropagation(); onAdd(); }} className={className}>
      <Plus size={12} strokeWidth={2.6} />
    </button>
  );
}

/** A template's clips for the person's own pictures, and how long it runs. */
/** Where a thing of the library comes from: the community's when someone sent it (`by`), else OpenFilm's own. */
const sourceOf = (item: LibraryItem): Source => (item.by ? 'community' : 'official');

function TemplateBadge({ item }: { item: LibraryItem }) {
  const t = useT();
  const secs = Math.round((item.durationMs ?? 0) / 1000);
  return (
    <span className="pointer-events-none absolute bottom-1 left-1 rounded-[4px] bg-black/55 px-1.5 py-[1px] text-[10px] font-medium tabular-nums text-white">
      {item.slots ? `${t('assetDrawer.slots').replace('{n}', String(item.slots))} · ` : ''}{secs}s
    </span>
  );
}

/**
 * A row that scrolls sideways: whether it holds more than it shows (`over`) and is scrolled to its end, kept as it
 * scrolls and as it is sized; `toggle` takes it to its end, or from there back to its start.
 */
function useSideways() {
  const ref = React.useRef<HTMLElement>(null);
  const [state, setState] = React.useState({ over: false, end: false });
  const read = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const over = el.scrollWidth > el.clientWidth + 1;
    const end = over && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    setState((s) => (s.over === over && s.end === end ? s : { over, end }));
  }, []);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, [read]);
  const toggle = () => ref.current?.scrollTo({ left: state.end ? 0 : ref.current.scrollWidth, behavior: 'smooth' });
  return { ref, read, toggle, ...state };
}

/* what is put on the film itself (a filter, an effect, a transition, a template): square cards, shown on the film's
   own picture where they can be */
const ON_FILM = new Set<Category>(['filter', 'effect', 'transition', 'template']);

function Card({ item, lang, picked, kept, square, here, hover, previewing, onPick, onAdd }: {
  item: LibraryItem; lang: ReturnType<typeof useLanguage>; picked: boolean; kept: boolean; square: boolean; here: HereState; hover: LibraryHover; previewing: boolean;
  onPick: () => void; onAdd: () => void;
}) {
  const t = useT();
  /* Static posters keep the grid from running pages or decoding video before a click. */
  const fit = item.cat === 'sticker' ? 'object-contain' : 'object-cover';
  const name = nameOf(item.name, lang);
  /* a text style and the line of words in the page's own: drawn in the app's language */
  const drawn = item.kind === 'textstyle' || item.kind === 'textmotion' || item.id === TEXT_COMPONENT;
  return (
    <div
      data-library-card={item.id}
      {...hover}
      aria-busy={here === 'fetching'}
      className="group relative min-w-0 cursor-default select-none"
      draggable
      onDragStart={dragOf(item, name)}
      onDragEnd={() => clearResourceDrag()}
      onClick={(e) => { if (e.detail < 2) onPick(); }}
      aria-label={name}
    >
      <div className={`relative overflow-hidden rounded-md bg-[var(--bg-field)] ${square ? 'aspect-square' : 'aspect-video'} ${picked ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-transparent group-hover:ring-[var(--text-faint)]'}`}>
        {item.kind === 'look'
          ? <img src={item.sample ? libraryUrl(item.sample) : PLAIN} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover"
              style={{ filter: item.filter }}
              onError={(e) => { const el = e.currentTarget; if (el.dataset.fallback) return; el.dataset.fallback = '1'; el.src = PLAIN; }} />
          /* a sticker whole in its square card (a wide one is not cut at its ends); loaded as it comes into view */
          : drawn ? <TextStyleSample lang={lang} vars={item.vars} {...(item.id === TEXT_COMPONENT ? { words: name } : {})} />
          /* a poster the installed copy has not got fades to the card's own field colour: no broken icon, no black square,
             and still no page or video before hover */
          : <img src={posterUrl(item)} alt="" draggable={false} loading="lazy" decoding="async" className={`absolute inset-0 h-full w-full ${fit}`}
              onError={(e) => { e.currentTarget.style.opacity = '0'; }} />}
        {previewing ? (
          <video src={item.kind === 'group' ? templatePreviewUrl(item) : previewUrl(item)} data-library-hover-preview="" autoPlay muted loop playsInline
            onPlaying={(e) => { e.currentTarget.style.opacity = '1'; }}
            className={`pointer-events-none absolute inset-0 h-full w-full opacity-0 ${fit}`} />
        ) : null}
        {/* the star and the download or add control side by side */}
        <span className="absolute bottom-1 right-1 flex items-center gap-1">
          <StarButton item={item} kept={kept} className={`${ROUND} bg-black/55 ${kept ? 'grid text-[#ffd35a]' : 'hidden text-white group-hover:grid'}`} />
          {/* the download badge changes to an add button when the asset is ready */}
          <HereButton here={here} addTip={addTip(item, t)} onAdd={onAdd} onRetry={onPick} className={`${ROUND} bg-black/55 text-white`} show={picked ? 'grid' : 'hidden group-hover:grid'} />
        </span>
        {item.kind === 'group' ? <TemplateBadge item={item} /> : null}
        <SourceBadge source={sourceOf(item)} />
      </div>
      {/* the new line's card says its name itself */}
      {item.id === TEXT_COMPONENT ? null : <div className={`mt-1.5 truncate px-0.5 text-[11.5px] ${picked ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text)]'}`}>{name}</div>}
    </div>
  );
}
