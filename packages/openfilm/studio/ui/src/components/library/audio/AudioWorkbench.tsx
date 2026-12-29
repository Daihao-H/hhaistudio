/**
 * The audio workbench: one frame for every kind of audio work — music, sound effects, voice-over. Above, the modes
 * of the kind (what is being made) and the model it is made with, and where that model stands; on the left, what is
 * asked for; on the right, what came of it.
 *
 * Each mode asks for what its own part of the contract needs (docs/AUDIO-DOMAIN-PLAN §4.3 and §4.4) and says what it
 * can really do — a remix follows the reference audio instead of copying it, a continuation joins a new part behind the
 * original because the engine has no "carry on from here", and a new style is asked for in words because the engine
 * takes no style reference audio. Nothing is promised past that.
 *
 * A mode whose model cannot run on this computer keeps its whole form and its button disabled, with one line saying
 * why: §4.2 rules out a first experience that ends in a 400.
 *
 * The modes the server already answers (a music or a sound effect from words) keep their own panel (./sfx/AiGeneratePanel):
 * it is the same request, the same cancel, the same place the file lands.
 */
import React from 'react';
import { Check, ChevronDown, MoreHorizontal, Search, Sparkles, Square } from 'lucide-react';
import { api, type AceSongInfo, type BreezeStatus, type BreezeVoice } from '@/api';
import { useT } from '@/i18n';
import { Popover } from '../../Popover';
import type { AudioFileFacts, AudioPurpose } from '@/lib/audio-files';
import {
  GENERATED_PREFIX, readResultFolders, writeResultFolders, type AudioDomain, type ResultFolders,
} from '@/lib/audio-result-folders';
import {
  isAceMusic, MUSIC_DURATION_DEFAULT, MUSIC_DURATION_MAX, MUSIC_DURATION_MIN,
} from '@/lib/audio-node/music-duration';
import { studioHost } from '@/lib/host';
import {
  cancelLocalModelRun, extendLocalModelRun, fetchLocalModelRun, localRunWaitOf,
  localStatusOf, useLocalModelFolders, useLocalModels, useVoiceEngines, voiceStatusOf, type LocalKind,
} from '@/lib/local-models';
import { useProviders, modelChoiceHint } from '@/lib/providers';
import { AiGeneratePanel } from '../sfx/AiGeneratePanel';
import { GenProgress, useGenerationProgress } from '@/components/GenProgress';
import type { AudioOrigin } from '@/lib/audio-node/audio-node-meta';
import { recallAudioOrigin, rememberAudioOrigin, workbenchAudioOrigin } from '@/lib/audio-node/audio-origin';
import { workbenchPrefillTarget } from '@/lib/audio-node/audio-jump';
import { SfxLibraryPanel } from '../sfx/SfxLibraryPanel';
import { OnlineMusicPanel, type OnlineMusicRefresh } from './OnlineMusicPanel';
import { AudioDropZone } from './AudioDropZone';
import { AudioModelBar } from './AudioModelBar';
import { AudioResultList, type AudioResultItem } from './AudioResultList';
import { InsertToolbar } from './InsertToolbar';
import { MyVoices, myVoiceOf, type MyVoice, type ServerVoice } from './MyVoices';
import { DubScriptPanel } from './DubScriptPanel';
import type { DubScriptPlaceInput } from '@/lib/dub-script-api';
import type { Player } from '../AudioList';
import type { AudioPreviewItem } from './AudioPreview';

export type { AudioDomain };

/** A request from outside (a timeline clip's menu): open this mode with that piece of audio as its reference. */
export interface AudioWorkbenchInitial {
  domain: 'music';
  /** 'refresh': 翻新已有音频 —— 素材库 → 音乐 → 在线，把这段音频交给在线服务重做 */
  mode: 'remix' | 'continue' | 'refresh';
  /** the project's own audio file (no `#t=` trim, never Saved's) */
  source: string;
  sourceName?: string;
  /** 'refresh' 的预设风格：后台随请求发出的提示词，面板里不显示 */
  stylePrompt?: string;
}

/** What a run made, told to the page that opened the workbench (a continuation fills in behind its clip there). */
export interface AudioMade {
  path: string;
  durationMs?: number;
  seconds: number;
  mode: 'clone' | 'continue' | 'style';
  origin?: AudioOrigin;
}

/** One mode: what is being made, the words for it, the file it takes (if any), and how the server is asked. */
export interface AudioMode {
  id: string;
  /** the word for it (an i18n path) */
  word: string;
  /** the model kind it is made with */
  kind: LocalKind;
  /** what a file dropped here is for (null: the mode takes no file) */
  purpose: AudioPurpose | null;
  /** the modes the server answers keep their own panel (./sfx/AiGeneratePanel) */
  panel?: boolean;
  /** the server answers this one end to end; without it the form is ready and the button waits */
  live?: boolean;
  /** what it asks the server with: the verb, and the mode of the contract (§4.3) */
  verb?: 'music' | 'sfx' | 'tts';
  mode?: 'clone' | 'continue' | 'style';
  /** a voice made from a sample goes to the voice library instead of a generation */
  voice?: boolean;
}

/**
 * The modes of each kind, and what each one asks the server. A remix is the contract's `clone` mode: the server maps it
 * to the engine's `cover` route, the one that follows a piece of audio (src/local-audio.mjs ROUTES), and its reference
 * audio is posted as `referenceAudio`, the project-relative path the server checks and normalizes (§4.3).
 *
 * All of them are `live` now: the contract's `mode` and `referenceAudio` reach the engine (`get.mjs` holds `--mode` to
 * its choices and takes `--source`), so a click answers instead of waiting.
 */
const MODES: Record<AudioDomain, AudioMode[]> = {
  music: [
    { id: 'generate', word: 'generate', kind: 'music', purpose: null, panel: true, live: true },
    { id: 'remix', word: 'remix', kind: 'music', purpose: 'reference', verb: 'music', mode: 'clone', live: true },
    { id: 'continue', word: 'continue', kind: 'music', purpose: 'source', verb: 'music', mode: 'continue', live: true },
    { id: 'style', word: 'style', kind: 'music', purpose: 'reference', verb: 'music', mode: 'style', live: true },
  ],
  sfx: [
    { id: 'generate', word: 'generate', kind: 'sfx', purpose: null, panel: true, live: true },
  ],
  tts: [
    { id: 'speak', word: 'speak', kind: 'tts', purpose: null, verb: 'tts', live: true },
    { id: 'clone', word: 'clone', kind: 'clon', purpose: 'clone', voice: true, live: true },
  ],
};

/** The mode last used in each kind, kept while the drawer closes and opens again. */
const LAST_MODE: Partial<Record<AudioDomain, string>> = {};

/* 正在跑的那件，按「类别 + 项目」记着：切界面/关抽屉回来接着看进度；退出应用即失效 */
const workbenchRunKey = (domain: AudioDomain, root: string) => `openfilm.audio.${domain}.${root}`;

/* what a run may take, in seconds: the numbers `openfilm get` itself holds each verb to */
const SECONDS: Record<'music' | 'sfx', { min: number; max: number; start: number }> = {
  /* the music bounds are the shared ones (music-duration.ts, also used by get.mjs); sfx keeps its own verb bounds */
  music: { min: MUSIC_DURATION_MIN, max: MUSIC_DURATION_MAX, start: MUSIC_DURATION_DEFAULT },
  sfx: { min: 0.5, max: 22, start: 3 },
};

const FIELD = 'w-full rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'block text-[12px] font-medium text-[var(--text-faint)]';

/** Where the server keeps what it makes, as the library's paths name it. */
const GENERATED = 'saved/generated/';

/** The basename of a Saved path (the Saved layer is flat, but read the name defensively). */
const basenameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** A file read as a data URL: the voice library takes a sample posted as one. */
const dataUrlOf = (file: File) => new Promise<string>((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result ?? ''));
  reader.onerror = () => fail(reader.error ?? new Error('the file could not be read'));
  reader.readAsDataURL(file);
});

/** What the list of a file it made is keyed by: the saved copy when there is one, else the project's, else the run. */
const keyOf = (item: AudioResultItem) => item.play ?? item.path ?? item.id;

/**
 * Breeze TTS 2's voices, searchable: its built-in voice designs and VoiceLab's own presets. ↑↓ move, Enter picks,
 * Esc closes — the same keys the model picker above takes.
 */
function BreezeVoicePicker({ voices, value, onChange }: { voices: BreezeVoice[]; value: string; onChange: (id: string) => void }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const box = React.useRef<HTMLDivElement | null>(null);
  const chosen = voices.find((one) => one.id === value);
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? voices.filter((one) => one.name.toLowerCase().includes(needle) || one.lang.includes(needle) || one.id.toLowerCase().includes(needle))
    : voices;
  const at = Math.min(active, Math.max(0, shown.length - 1));
  const choose = (one: BreezeVoice) => { onChange(one.id); setOpen(false); setQuery(''); };

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => { setOpen((was) => !was); setQuery(''); setActive(0); }}
        aria-expanded={open} aria-haspopup="listbox" aria-label={t('audioWork.breeze.voice')}
        className={`${FIELD} mt-1 flex items-center justify-between gap-2 text-left`}>
        <span className="min-w-0 truncate">{chosen ? chosen.name : t('audioWork.breeze.voice')}</span>
        <ChevronDown size={12} className="shrink-0 text-[var(--text-faint)]" />
      </button>
      {open ? (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-lg">
          <div className="border-b border-[var(--border)] p-1.5">
            <div className="flex items-center gap-1.5 rounded-[6px] bg-[var(--bg-field)] px-2">
              <Search size={12} className="shrink-0 text-[var(--text-faint)]" />
              <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(shown.length - 1, at + 1)); }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(0, at - 1)); }
                  else if (e.key === 'Enter') { e.preventDefault(); const one = shown[at]; if (one) choose(one); }
                  else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
                }}
                placeholder={t('audioWork.breeze.search')} aria-label={t('audioWork.breeze.search')}
                className="h-7 w-full min-w-0 bg-transparent text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
            </div>
          </div>
          <div role="listbox" aria-label={t('audioWork.breeze.voice')} className="max-h-[220px] overflow-y-auto p-1">
            {shown.length ? shown.map((one, i) => (
              <button key={one.id} type="button" role="option" aria-selected={one.id === value}
                onMouseEnter={() => setActive(i)} onClick={() => choose(one)}
                className={`flex w-full min-w-0 items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12px] transition ${i === at ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                <span className="min-w-0 flex-1 truncate text-[var(--text)]">{one.name}</span>
                {one.lang === 'clone' ? null : <span className="shrink-0 text-[11px] uppercase text-[var(--text-faint)]">{one.lang}</span>}
              </button>
            )) : (
              <p className="px-2 py-2 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.breeze.voiceEmpty')}</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AudioWorkbench({ domain, audioPlayer, folder, projectId, onOpenSettings, onAdd, onMade, initial, prefill, myVoices, onMakeVoice, onRemoveVoice, onPlaceScript, stacked = false }: {
  domain: AudioDomain;
  /** the drawer's one preview player: list rows, the source viewer and its transport all share it */
  audioPlayer: Player<AudioPreviewItem>;
  /** the project's own folder: what is made lands in it (nothing is offered without one) */
  folder?: string | null;
  /** the project it is made in: a file of this computer is brought into it, and it is asked how long one is */
  projectId?: string | null;
  /** Settings → Services → Local services, where a model is made ready */
  onOpenSettings?: () => void;
  /** put a made thing on the film at the playhead */
  onAdd?: (path: string, durationMs?: number, origin?: AudioOrigin) => void | Promise<boolean>;
  /** a made piece of music: the page opened from a clip uses it to fill in a continuation */
  onMade?: (made: AudioMade) => void;
  /** open on this mode, with this audio as the reference (a timeline clip's menu); applied once per object */
  initial?: AudioWorkbenchInitial;
  /** Open with these words already typed in the prompt / speech / style field; applied once per `n`. */
  prefill?: { prompt: string; n: number; voiceId?: string };
  /** the voices this computer has cloned (read from the server here when it is not given) */
  myVoices?: MyVoice[];
  onMakeVoice?: () => void;
  onRemoveVoice?: (voice: MyVoice) => void;
  /** 多人脚本：把整批做好的句子一次原子铺到时间轴（并带上字幕轨） */
  onPlaceScript?: (input: DubScriptPlaceInput) => Promise<string | null>;
  /** docked at the bottom: the drawer is wide but low, so one scrolling column beats two short panes */
  stacked?: boolean;
}) {
  const t = useT();
  const { models } = useLocalModels();
  const engines = useVoiceEngines();
  const { data: folders } = useLocalModelFolders();
  const providers = useProviders();
  const modes = MODES[domain];
  const [modeId, setModeId] = React.useState(() => LAST_MODE[domain] ?? modes[0]!.id);
  const mode = modes.find((m) => m.id === modeId) ?? modes[0]!;
  /* 音乐/音效两页多一个去处：这台电脑上已有的声音（components/library/sfx/SfxLibraryPanel）；
     音乐再多一个「在线」：用已登录的服务商（如 Mozart AI）出歌（./OnlineMusicPanel） */
  const tabs: Array<'make' | 'online' | 'script' | 'shelf'> = domain === 'music' ? ['make', 'online', 'shelf'] : domain === 'tts' ? ['make', 'script', 'shelf'] : ['make', 'shelf'];
  const [source, setSource] = React.useState<'make' | 'online' | 'script' | 'shelf'>('make');
  /* the modes' menu (⋯ beside the name of the one in force) */
  const [modesOpen, setModesOpen] = React.useState(false);
  const [words, setWords] = React.useState('');
  const [style, setStyle] = React.useState('');
  /* 纯音乐：只有 yue2 的音乐表单显示这个勾；勾上时服务端走「先写谱、再搬旋律」的两段式 */
  const [instrumental, setInstrumental] = React.useState(false);
  const [secondsText, setSecondsText] = React.useState('');
  const [voiceId, setVoiceId] = React.useState('');
  const [name, setName] = React.useState('');
  const [files, setFiles] = React.useState<AudioFileFacts[]>([]);
  /* a reference brought in from a clip's menu: not a file of this computer, so it has no facts to check */
  const [given, setGiven] = React.useState<{ path: string; name: string } | null>(null);
  /* 翻新已有音频（在线页）：源音频与后台提示词，交给在线面板一次 */
  const [onlineStart, setOnlineStart] = React.useState<OnlineMusicRefresh | null>(null);
  const [purpose, setPurpose] = React.useState<AudioPurpose>(mode.purpose ?? 'reference');
  const [results, setResults] = React.useState<AudioResultItem[]>([]);
  const [runs, setRuns] = React.useState<AudioResultItem[]>([]);
  /* the result list's own shape (lib/audio-result-folders): read for this project's root, written as it changes */
  const [shelf, setShelf] = React.useState<ResultFolders>(() => readResultFolders((folder ?? '').trim()));
  const shelfRoot = React.useRef((folder ?? '').trim());
  const [favorites, setFavorites] = React.useState<string[]>([]);
  const [made, setMade] = React.useState(0);
  const [voices, setVoices] = React.useState<MyVoice[] | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* Breeze TTS 2（本机 VoiceLab 侧车）：它的状态、音色与语气指令，只在模型是它时用 */
  const [breeze, setBreeze] = React.useState<BreezeStatus | null>(null);
  const [breezeVoices, setBreezeVoices] = React.useState<BreezeVoice[] | null>(null);
  const [breezeVoiceId, setBreezeVoiceId] = React.useState('');
  const [instruction, setInstruction] = React.useState('');
  const [breezeStarting, setBreezeStarting] = React.useState(false);
  /* ACE Music 的复刻/续写：源歌来自本机生成过的歌（results），编号与是否带谱由侧车按落地文件名反查。
     `songInfo` 的 undefined 是「还没问过」，null 是「问过、没有编号」（X16 要明说，不许静默）。 */
  const [songPath, setSongPath] = React.useState('');
  const [songInfo, setSongInfo] = React.useState<Record<string, AceSongInfo | null | undefined>>({});
  /* 复刻：新的编曲风格（原歌的 caption 预填，允许清空）、沿用原歌词（默认开，关掉就是纯音乐） */
  const [coverCaption, setCoverCaption] = React.useState('');
  const [keepLyrics, setKeepLyrics] = React.useState(true);
  /* 续写：保留前多少秒（默认 30，范围 5–600；切点服务端向下取整到 0.08 秒） */
  const [keepSecondsText, setKeepSecondsText] = React.useState('30');
  /* SheetSage2 装了没有（复刻无谱歌才需要）：状态块用 */
  const [sheetsage2, setSheetsage2] = React.useState<{ ready: boolean; folder: string; error?: string } | null>(null);
  /* the box the one-click tone / pause / filler snippets go into */
  const wordsRef = React.useRef<HTMLTextAreaElement | null>(null);
  /* the request in flight (cloud voices only: the local runs are tasks), and how each run was asked (so that a failed
     one can be asked again) */
  const abort = React.useRef<AbortController | null>(null);
  /* the local runs asked to stop: their poll ends as cancelled instead of waiting out the server's answer */
  const cancelled = React.useRef(new Set<string>());
  const replays = React.useRef(new Map<string, () => void>());

  const root = (folder ?? '').trim();
  /* another project's folders never show here: a root change reads that project's shape instead */
  React.useEffect(() => {
    if (shelfRoot.current === root) return;
    shelfRoot.current = root;
    setShelf(readResultFolders(root));
  }, [root]);
  const changeShelf = (next: ResultFolders) => {
    setShelf(next);
    writeResultFolders(root, next);
  };
  const limits = mode.verb === 'sfx' ? SECONDS.sfx : SECONDS.music;
  const seconds = within(Number(secondsText) || limits.start, limits.min, limits.max);
  /* 续写的切点：默认 30 秒，范围 5–600（与 get.mjs 的 --keep-seconds 一致） */
  const keepSeconds = within(Math.round(Number(keepSecondsText) || 30), 5, 600);
  const busy = runs.some((one) => one.state === 'running');
  /** 正在跑的那次任务号（真进度从这里取）；和 taskRef 同步，只是它是 state、能驱动进度条 */
  const [liveTask, setLiveTask] = React.useState<string | null>(null);
  const live = useGenerationProgress(liveTask, busy);
  /** 正在跑的这件还剩多久、还能再等几次（§3.2-D）：到点前两分钟才问人，而不是到点后静默切断 */
  const [wait, setWait] = React.useState<{ deadlineAt: number; extended: number; extendMax: number } | null>(null);
  const taskRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!busy) { setWait(null); return undefined; }
    let stopped = false;
    const ask = async () => {
      const id = taskRef.current;
      if (!id) return;
      try {
        const data = await fetchLocalModelRun(id);
        if (stopped) return;
        setWait(localRunWaitOf(data));
      } catch { /* 运行本身的回答才是准的 */ }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 10_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [busy]);

  /** 继续等待：+10 分钟，最多两次；到上限后照常结束 */
  const waitMore = async () => {
    const id = taskRef.current;
    if (!id) return;
    try {
      const next = await extendLocalModelRun(id);
      if (next) setWait(next);
    } catch { /* 加不上就按原时限结束 */ }
  };
  /* the model it is made with: a mode whose model cannot run here is not offered as a button that fails (§4.2).
     A kind can have more than one on (ACE-Step and ACE Music are both music), so the one chosen is the one asked
     about — providers first, else this kind's own selection, as AudioModelBar reads it. */
  const chosenModel = providers.state?.model[mode.kind] ?? modelChoiceHint(mode.kind) ?? folders?.[mode.kind]?.selected;
  /* ACE Music V1 Flash 现在有自己的复刻（跟着原歌的乐谱重新编曲）与续写（保留原曲前 N 秒接着写），都不用参考
     音频 —— 源歌从下面的选择器里挑，编号由侧车按落地文件名反查；「转风格」还没有单独的做法，仍置灰，文案说
     「复刻」和「续写」可以用。ace_step 三个照旧，参考音频路线不变。 */
  const aceChosen = domain === 'music' && typeof chosenModel === 'string' && isAceMusic(chosenModel);
  const aceModeOff = (id: string) => aceChosen && id === 'style';
  /* 复刻 / 续写这两个 tab 在 ACE 下换成源歌表单（不走参考音频） */
  const aceSource = aceChosen && Boolean(mode.mode);
  const ready = (mode.kind === 'tts' || mode.kind === 'clon' ? voiceStatusOf(engines, mode.kind) : localStatusOf(models, mode.kind, chosenModel ?? null)).status === 'ready';
  /* the family of that model: yue2 makes songs with vocals and its engine demands a style in every mode
     (src/local-audio.mjs), not only in the style-remix one; ace_step keeps working exactly as before. */
  const chosenScan = chosenModel ? (folders?.[mode.kind]?.models ?? []).find((one) => one.id === chosenModel) : undefined;
  const chosenLibrary = chosenModel && !chosenScan ? (models ?? []).find((one) => one.id === chosenModel) : undefined;
  const modelFamily = [chosenModel, chosenLibrary?.name, chosenScan?.name].filter(Boolean).join(' ').toLowerCase().replace(/[-_]+/g, '_');
  const songs = mode.kind === 'music' && modelFamily.includes('yue2');
  const styleNeeded = mode.mode === 'style' || songs;
  /* 配音选的是 Breeze TTS 2 时，表单换成它的音色、语气指令与侧车状态；其余模型完全保持原样 */
  const isBreeze = mode.verb === 'tts' && chosenModel === 'breeze_tts_2';

  React.useEffect(() => { LAST_MODE[domain] = mode.id; }, [domain, mode.id]);
  /* a new mode takes its own purpose (the file it wants) */
  React.useEffect(() => { if (mode.purpose) setPurpose(mode.purpose); }, [mode.purpose]);
  /* its own length again, in the numbers of the verb it asks with (a continued one starts at the part it adds) */
  React.useEffect(() => {
    setSecondsText(String(mode.mode === 'continue' ? 15 : (mode.verb === 'sfx' ? SECONDS.sfx : SECONDS.music).start));
  }, [mode.verb, mode.mode]);
  /* 面板走了不碰运行：本机生成在服务端继续，回来还在列表里；只有云端音色这类长请求随面板收掉 */
  React.useEffect(() => () => abort.current?.abort(), []);
  /* a clip's menu asked for this mode with its audio as the reference: applied once, when that request is a new one —
     never on every render, and never over words the person is already writing */
  const started = React.useRef<AudioWorkbenchInitial | null>(null);
  React.useEffect(() => {
    if (!initial || started.current === initial) return;
    started.current = initial;
    setProblem(null);
    /* 翻新已有音频：不打开发挥页，直接开「在线」，把这段音频与预设风格带过去 */
    if (initial.mode === 'refresh') {
      setSource('online');
      setOnlineStart({
        source: { path: initial.source, name: initial.sourceName ?? basenameOf(initial.source) },
        prompt: initial.stylePrompt ?? '',
      });
      return;
    }
    setModeId(initial.mode);
    setFiles([]);
    setGiven({ path: initial.source, name: initial.sourceName ?? basenameOf(initial.source) });
  }, [initial]);
  /* the online panel has taken the refresh request: it is not applied again when the tab is left and come back to */
  React.useEffect(() => {
    if (onlineStart && source === 'online') setOnlineStart(null);
  }, [onlineStart, source]);
  /* 外部入口（时间线「AI 音效」、双击音频片段）带来的预填词：按 `n` 只填一次，切回「生成」页签 */
  const [panelPrefill, setPanelPrefill] = React.useState<{ text: string; n: number } | null>(null);
  const prefillSeen = React.useRef(0);
  React.useEffect(() => {
    if (!prefill || prefill.n === prefillSeen.current) return;
    prefillSeen.current = prefill.n;
    setProblem(null);
    setSource('make');
    /* 不看闭包里的旧 mode.panel：音乐无论之前在复刻/续写/风格哪一页，都切回 generate 并把词交给 AiGeneratePanel 的 style */
    const target = workbenchPrefillTarget(domain);
    setModeId(target.modeId);
    if (target.viaPanel) setPanelPrefill({ text: prefill.prompt, n: prefill.n });
    else {
      setWords(prefill.prompt);
      if (prefill.voiceId) setVoiceId(prefill.voiceId);
    }
  }, [prefill, domain]);

  /* what has been made (the server's own list), asked again when something new lands.
     Only this workbench's own generations are listed: Saved is flat, so filter by the filename prefix of `domain`. */
  React.useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/saved/files', { cache: 'no-store' });
        const body = await res.json().catch(() => null) as { files?: Array<{ path?: unknown }> } | null;
        const prefixes = GENERATED_PREFIX[domain];
        const list = (body?.files ?? [])
          .map((f) => (typeof f.path === 'string' ? f.path : ''))
          .filter((path) => path.startsWith(GENERATED) && prefixes.some((p) => basenameOf(path).startsWith(p)))
          /* 只有 play：`saved/...` 是 Saved 库的路径，不在项目里；当成 path 拖进时间轴会写出项目里不存在的 src，
             预览整部片子因此读不出长度而全黑。带 saved 标记拖，放下时由 takeSaved 复制进项目再落 clip */
          .map((path) => ({ id: path, play: path, name: path.slice(GENERATED.length), state: 'done' as const }))
          .reverse();
        setResults(list);
      } catch {
        setResults([]);
      }
    })();
  }, [made, domain]);

  /* 反查一首歌的 ACE 编号（本机文件、都很便宜）：下拉要标「带谱/无谱」，选中要有编号才能发。查过的不重复问。 */
  const askSong = (path: string) => {
    if (!path || songInfo[path] !== undefined) return;
    setSongInfo((kept) => ({ ...kept, [path]: undefined }));
    void api.aceMusicSong(path).then((said) => {
      setSongInfo((kept) => ({ ...kept, [path]: said }));
    }, () => {
      setSongInfo((kept) => ({ ...kept, [path]: null }));
    });
  };
  /* 下拉一打开就把没问过的都问一遍（songInfo 不进依赖：问了它就会变，不能再触发一轮） */
  React.useEffect(() => {
    if (!aceSource) return;
    for (const one of results) askSong(one.play ?? '');
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [aceSource, results]);
  /* 默认选中：只默认选带谱的歌（Q1）；无谱的标出来但不自动选 */
  React.useEffect(() => {
    if (!aceSource || songPath) return;
    const first = results.map((one) => one.play ?? '').find((path) => songInfo[path]?.hasScore === true);
    if (first) setSongPath(first);
  }, [aceSource, results, songInfo, songPath]);
  /* 复刻的「新编曲风格」预填原歌的 caption（Q3）：每首歌只预填一次，之后允许清空改写 */
  const prefilledFor = React.useRef('');
  React.useEffect(() => {
    if (!aceSource || mode.mode !== 'clone' || !songPath) return;
    const said = songInfo[songPath];
    if (said?.caption && prefilledFor.current !== songPath) {
      prefilledFor.current = songPath;
      setCoverCaption(said.caption);
    }
  }, [aceSource, mode.mode, songPath, songInfo]);
  /* SheetSage2 的状态（复刻无谱歌才用）：选了新歌或换了 tab 就问一遍 */
  React.useEffect(() => {
    if (!aceSource || mode.mode !== 'clone') { setSheetsage2(null); return undefined; }
    let stopped = false;
    void api.aceMusicCoverStatus().then((said) => { if (!stopped) setSheetsage2(said); }, () => { if (!stopped) setSheetsage2(null); });
    return () => { stopped = true; };
  }, [aceSource, mode.mode, songPath]);

  /* the voices of this computer: the server's list, read here so that the list and the voice picker agree. A read
     that fails is tried twice more before the list is said to be empty — a slow start must not look like "no voice" */
  const readVoices = React.useCallback(async function read(attempt = 0): Promise<void> {
    if (myVoices) return;
    try {
      const res = await fetch('/api/voices', { cache: 'no-store' });
      const body = await res.json().catch(() => null) as { voices?: ServerVoice[] } | null;
      setVoices((body?.voices ?? []).map(myVoiceOf));
    } catch {
      if (attempt < 2) {
        await new Promise((done) => window.setTimeout(done, 700 * (attempt + 1)));
        return read(attempt + 1);
      }
      setVoices([]);
    }
  }, [myVoices]);
  React.useEffect(() => { void readVoices(); }, [readVoices, made]);

  const mine = React.useMemo(() => myVoices ?? voices ?? [], [myVoices, voices]);
  /* nothing answered yet: say "…" rather than "no voice here" (the list may well have some) */
  const voicesLoading = !myVoices && voices === null;
  /* the voice it speaks with: the first one, until another is picked — and never one that is no longer there */
  React.useEffect(() => {
    if (voiceId && mine.some((voice) => voice.id === voiceId)) return;
    setVoiceId(mine[0]?.id ?? '');
  }, [mine, voiceId]);

  /* Breeze 的状态：未就绪时每 2 秒问一次，就绪后停下，组件卸载时清掉 */
  React.useEffect(() => {
    if (!isBreeze) { setBreeze(null); return; }
    let stopped = false;
    let timer: number | null = null;
    const tick = async () => {
      try {
        const said = await api.breezeStatus();
        if (stopped) return;
        setBreeze(said);
        if (!said.ready) timer = window.setTimeout(() => void tick(), 2000);
      } catch {
        if (!stopped) timer = window.setTimeout(() => void tick(), 2000);
      }
    };
    void tick();
    return () => { stopped = true; if (timer) window.clearTimeout(timer); };
  }, [isBreeze]);

  /* 选中 Breeze 就自动启动并加载模型：不再需要先点“启动”。每个挂载周期只触发一次；上一次失败（有 error）时
     不自动重试，把“重试”留给状态行，避免反复拉起进程。服务端会复用已在跑的实例。 */
  const breezeAuto = React.useRef(false);
  React.useEffect(() => {
    if (!isBreeze || breezeAuto.current || !breeze) return;
    if (!breeze.configured || breeze.ready || breeze.loading || breeze.error) return;
    breezeAuto.current = true;
    setBreezeStarting(true);
    void api.breezeStart()
      .then((said) => setBreeze(said), () => { /* 启动失败的原因由状态轮询显示 */ })
      .finally(() => setBreezeStarting(false));
  }, [isBreeze, breeze]);

  /* Breeze 的音色：内置的配音设计，加上 VoiceLab 里已存的预设；默认第一条中文音色 */
  React.useEffect(() => {
    if (!isBreeze) { setBreezeVoices(null); setBreezeVoiceId(''); return; }
    let stopped = false;
    void api.breezeVoices().then((list) => { if (!stopped) setBreezeVoices(list); }, () => { if (!stopped) setBreezeVoices([]); });
    return () => { stopped = true; };
  }, [isBreeze]);
  /* the voices cloned with Breeze on this computer: Breeze reads their sample at generation time (zero-shot), so they
     are offered beside its own designs and VoiceLab presets — a clone made here is used the same way */
  const breezeCloned = React.useMemo<BreezeVoice[]>(
    () => mine.filter((voice) => voice.engine === 'breeze')
      .map((voice) => ({ id: `voice:${voice.id}`, name: voice.name, lang: 'clone', kind: 'voice' })),
    [mine],
  );
  const breezeChoices = React.useMemo(() => [...(breezeVoices ?? []), ...breezeCloned], [breezeVoices, breezeCloned]);
  React.useEffect(() => {
    if (!breezeChoices.length) return;
    if (breezeVoiceId && breezeChoices.some((one) => one.id === breezeVoiceId)) return;
    setBreezeVoiceId((breezeChoices.find((one) => one.lang === 'zh') ?? breezeChoices[0]!).id);
  }, [breezeChoices, breezeVoiceId]);

  /** 启动 Breeze（服务没起就起，等模型加载）；失败的原因原样留在状态行，可再点重试。 */
  const startBreeze = async () => {
    setBreezeStarting(true);
    try {
      setBreeze(await api.breezeStart());
    } catch (e) {
      const said = e instanceof Error && e.message ? e.message : String(e);
      setBreeze((kept) => (kept ? { ...kept, error: said } : kept));
    } finally {
      setBreezeStarting(false);
    }
  };

  /** A file of this computer put into the project, so that the server can read it as one of the project's own. */
  const referenceOf = async (file: AudioFileFacts): Promise<string> => {
    if (file.path) return file.path;
    const at = file.file ? studioHost?.folders?.pathOf(file.file) ?? '' : '';
    if (!at || !projectId) throw new Error(t('audioWork.needPath'));
    const landed = await api.bring(projectId, [at], 'assets');
    if (!landed[0]) throw new Error(t('audioWork.needPath'));
    return landed[0];
  };

  /** What this mode asks for (§4.3), from what the form holds — null while it is not filled in yet. */
  const askOf = async (one: AudioMode): Promise<Record<string, unknown> | null> => {
    if (!root) return null;
    if (one.voice) {
      const sample = files[0];
      if (!sample) return null;
      const called = name.trim() || sample.name.replace(/\.[^.]+$/, '');
      /* 克隆用哪个引擎：在模型条里切了 clon 引擎，这里也要跟着发，服务端才按它复刻 */
      const clon = providers.state?.model.clon;
      const engine = clon ? { model: clon } : {};
      /* a sample of this computer travels as bytes; one of the project is read where it already is */
      return sample.file
        ? { name: called, sample: await dataUrlOf(sample.file), ...engine }
        : { folder: root, name: called, reference: sample.path, ...engine };
    }
    /* 生成要文字；复刻/续写/转风格只要参考音频（界面已去掉「要做什么」框），不再带空 prompt */
    const typed = words.trim();
    if (!typed && !one.mode) return null;
    if (one.verb === 'tts') {
      /* 真源：the kind's chosen model. body.model 照常发（scan: id 或库 id，后端不再把它当 loader 用）；tts 的引擎
         loader 只认 loader id，所以本地 .gguf 另走 body.weights（scan: id 解出的绝对路径）。库/内置模型不发 weights，
         让后端回落默认引擎权重。 */
      const chosen = providers.state?.model[one.kind] ?? folders?.[one.kind]?.selected;
      /* Breeze TTS 2：音色是一个内置的配音设计（它的 instruction）或 VoiceLab 的预设（presetId）；不发 voice，
         那是音色库（别的引擎）的复刻音色 */
      if (chosen === 'breeze_tts_2') {
        const picked = breezeChoices.find((voice) => voice.id === breezeVoiceId);
        if (!picked) throw new Error(t('audioWork.breeze.voiceMissing'));
        const typed = instruction.trim();
        /* a voice cloned here: Breeze reads its sample as a reference (its own clone mode), so no preset and no design */
        if (picked.kind === 'voice') {
          return {
            folder: root, verb: 'tts', model: 'breeze_tts_2', text: words.trim(),
            voice: picked.id.slice('voice:'.length),
            ...(typed ? { instruction: typed } : {}),
          };
        }
        const said = picked.kind === 'design' ? [picked.instruction ?? '', typed].filter(Boolean).join(' ') : typed;
        return {
          folder: root, verb: 'tts', model: 'breeze_tts_2', text: words.trim(),
          ...(picked.kind === 'preset' ? { presetId: picked.id } : {}),
          ...(said ? { instruction: said } : {}),
        };
      }
      /* 配音要音色：没有可用音色时说清楚，而不是静默 return null 让按钮看起来点了没反应（voice-missing 根因） */
      if (!voiceId) throw new Error(t('audioWork.voices.none'));
      /* the weight file travels as the model's own id: the server resolves it inside its root, so no machine path is
         sent from here (E3) */
      return {
        folder: root, verb: 'tts', text: words.trim(), voice: voiceId, voiceId,
        ...(chosen ? { model: chosen } : {}),
      };
    }
    /* ACE Music 的复刻/续写：源歌是侧车反查来的 ACE 编号，不走参考音频。服务端按 sourceSong 有无分发三条路，
       所以 `mode` 不发（发了会触发参考音频校验）；复刻不带 keepSeconds，续写两个都带。 */
    if (aceChosen && one.mode) {
      const said = songPath ? songInfo[songPath] : undefined;
      /* X16 不许静默：查不到编号就不发字段 —— 按钮点不了，界面已明说这首没有 ACE 编号 */
      if (!said?.id) return null;
      const caption = coverCaption.trim();
      if (one.mode === 'clone' && !caption) return null;
      return {
        folder: root,
        verb: one.verb,
        /* 复刻的新编曲风格就是新的 caption；续写不需要文字，服务端只要一个非空 prompt 兜底 */
        prompt: one.mode === 'clone' ? caption : (typed || t('audioWork.mode.continue')),
        sourceSong: said.id,
        /* 续写：保留前 N 秒（切点服务端向下取整到 0.08 秒）；复刻的长度沿用原歌，不发秒数 */
        ...(one.mode === 'continue' ? { keepSeconds } : {}),
        /* 关掉「沿用原歌词」＝ 纯音乐（显式空歌词，API.md: "empty for an instrumental"）；开着就不发，沿用原歌词 */
        ...(one.mode === 'clone' && !keepLyrics ? { lyrics: '' } : {}),
      };
    }
    const reference = one.mode ? (files[0] ? await referenceOf(files[0]) : given?.path ?? '') : '';
    if (one.mode && !reference) return null;
    return {
      folder: root,
      verb: one.verb,
      ...(one.mode ? { mode: one.mode } : {}),
      ...(typed ? { prompt: typed } : {}),
      /* yue2 的时长由引擎自己定：界面不给、请求也不发 */
      ...(one.verb === 'music' && songs ? {} : { seconds }),
      /* a yue2 song carries its style in every mode (its engine refuses one without it); ace_step only in a restyle */
      ...(style.trim() && (one.mode === 'style' || (one.verb === 'music' && songs)) ? { style: style.trim() } : {}),
      /* 纯音乐只对 yue2 有意义：服务端据此走两段式（src/local-audio.mjs 的 yue2 分支） */
      ...(one.verb === 'music' && songs && !one.mode && instrumental ? { instrumental: true } : {}),
      ...(one.mode ? { referenceAudio: reference } : {}),
    };
  };

  const settle = (id: string, patch: Partial<AudioResultItem>) => {
    setRuns((list) => list.map((one) => (one.id === id ? { ...one, ...patch } : one)));
  };

  /**
   * 本机生成是任务化的：POST 只说开跑（202 + taskId），结果按 taskId 轮询取。
   * 切走界面/关抽屉都不影响它；取消是请服务端停下，而不是把请求断掉。
   */
  const waitForTask = async (taskId: string): Promise<{ path?: string; saved?: string; warnings?: string[]; cancelled?: true; error?: string }> => {
    for (;;) {
      await new Promise((done) => window.setTimeout(done, 2000));
      if (cancelled.current.has(taskId)) return { cancelled: true };
      try {
        const data = await fetchLocalModelRun(taskId);
        if (data.state === 'running') continue;
        if (cancelled.current.has(taskId) || data.error?.code === 'cancelled') return { cancelled: true };
        if (data.state === 'done') {
          const result = data.result ?? {};
          return {
            ...(typeof result.path === 'string' ? { path: result.path } : {}),
            ...(typeof result.saved === 'string' ? { saved: result.saved } : {}),
            ...(Array.isArray(result.warnings) ? { warnings: result.warnings.filter((w): w is string => typeof w === 'string') } : {}),
          };
        }
        return { error: typeof data.error?.message === 'string' ? data.error.message : t('aiAudio.taskGone') };
      } catch { /* 问不到就下次再问 */ }
    }
  };

  /* 回来时接着看同一次运行：面板重挂载（切界面、关抽屉、换项目回来）也还在，任务本来就在服务端跑着 */
  React.useEffect(() => {
    type Held = { taskId?: string; runId?: string; name?: string; at?: number; origin?: AudioOrigin };
    const held = ((): Held | null => {
      try { return JSON.parse(sessionStorage.getItem(workbenchRunKey(domain, root)) ?? 'null') as Held | null; } catch { return null; }
    })();
    if (!held?.taskId) return undefined;
    const heldTask = held.taskId;
    let stopped = false;
    const runId = held.runId ?? `run-${held.at ?? Date.now()}`;
    const heldName = held.name ?? t(`audioWork.mode.${mode.word}`);
    taskRef.current = heldTask;
    setLiveTask(heldTask);
    setRuns((list) => (list.some((one) => one.id === runId) ? list
      : [{ id: runId, name: heldName, state: 'running' as const, summary: '' }, ...list]));
    void (async () => {
      const made = await waitForTask(heldTask);
      if (taskRef.current === heldTask) { taskRef.current = null; setLiveTask(null); setWait(null); }
      try { sessionStorage.removeItem(workbenchRunKey(domain, root)); } catch { /* 无所谓 */ }
      if (stopped) return;
      if (made.cancelled) { settle(runId, { state: 'failed', error: t('audioWork.result.cancelled') }); return; }
      if (made.path) {
        if (held.origin) { rememberAudioOrigin(made.path, held.origin); rememberAudioOrigin(made.saved, held.origin); }
        settle(runId, {
          state: 'done', path: made.path, play: made.saved ?? made.path,
          name: made.path.split('/').pop() ?? made.path,
          summary: [t(`audioWork.mode.${mode.word}`), ...(made.warnings ?? [])].join(' · '),
          ...(held.origin ? { origin: held.origin } : {}),
        });
        setMade((n) => n + 1);
        void lengthOf(made.path).then((ms) => { if (ms) settle(runId, { durationMs: ms }); });
        return;
      }
      settle(runId, { state: 'failed', error: made.error ?? t('aiAudio.error') });
    })();
    return () => { stopped = true; };
  }, [domain, root]);

  /** One request, and what the list says of it: running until it answers, then made — or why not. */
  const send = async (id: string, ask: (signal: AbortSignal | undefined) => Promise<Response>, origin?: AudioOrigin) => {
    const cloud = mode.voice;
    const controller = cloud ? new AbortController() : null;
    if (controller) abort.current = controller;
    replays.current.set(id, () => void send(id, ask, origin));
    try {
      const res = await ask(controller?.signal);
      let answer = await res.json().catch(() => ({})) as { taskId?: string; path?: string; saved?: string; error?: string; warnings?: string[] };
      if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`);
      /* 202：任务已开跑，结果在 runs/<taskId> 里 */
      if (!cloud && res.status === 202) {
        const made = await waitForTask(String(answer.taskId ?? taskRef.current ?? ''));
        if (made.cancelled) {
          settle(id, { state: 'failed', error: t('audioWork.result.cancelled') });
          return null;
        }
        if (!made.path) throw new Error(made.error ?? t('aiAudio.error'));
        answer = { ...answer, ...made };
      }
      /* a voice is not a file of the film: it is the voice list that changed, and it says so itself */
      if (origin) { rememberAudioOrigin(answer.path, origin); rememberAudioOrigin(answer.saved, origin); }
      if (mode.voice) setRuns((list) => list.filter((one) => one.id !== id));
      else settle(id, {
        state: 'done',
        path: answer.path,
        play: answer.saved ?? answer.path,
        ...(answer.path ? { name: answer.path.split('/').pop() ?? answer.path } : {}),
        summary: [t(`audioWork.mode.${mode.word}`), ...(answer.warnings ?? [])].join(' · '),
        ...(origin ? { origin } : {}),
      });
      /* 时长要问服务端探针：拖到时间轴时按它定长，不然只落 1 秒 */
      if (!mode.voice && answer.path) {
        void lengthOf(answer.path).then((ms) => { if (ms) settle(id, { durationMs: ms }); });
      }
      setMade((n) => n + 1);
      return answer;
    } catch (e) {
      settle(id, { state: 'failed', error: e instanceof Error && e.message ? e.message : String(e) });
      return null;
    } finally {
      abort.current = null;
      taskRef.current = null;
      setLiveTask(null);
      setWait(null);
      if (!cloud) { try { sessionStorage.removeItem(workbenchRunKey(domain, root)); } catch { /* 无所谓 */ } }
    }
  };

  const generate = async () => {
    if (busy) return;
    setProblem(null);
    let body: Record<string, unknown> | null;
    try {
      body = await askOf(mode);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return;
    }
    if (!body) return;
    if (!mode.voice) {
      /* 本地生成的这一件：先给它一个 id，运行中才能问剩余时间、继续等待（§3.2-D） */
      const task = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      taskRef.current = task;
      setLiveTask(task);
      body = { ...body, taskId: task };
      setWait(null);
    }
    const id = `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const origin = mode.voice ? undefined : mode.verb === 'tts'
      ? workbenchAudioOrigin({ verb: 'tts', model: body.model ?? chosenModel, prompt: typeof body.text === 'string' ? body.text : words.trim(), body, voiceId: typeof body.voiceId === 'string' ? body.voiceId : undefined })
      : mode.verb === 'music'
        ? workbenchAudioOrigin({ verb: 'music', model: body.model ?? chosenModel, prompt: (typeof body.style === 'string' && body.style.trim()) || words.trim(), body })
        : workbenchAudioOrigin({ verb: 'sfx', model: body.model ?? chosenModel, prompt: typeof body.prompt === 'string' ? body.prompt : words.trim(), body });
    const called = name.trim() || words.trim().slice(0, 60) || t(`audioWork.mode.${mode.word}`);
    /* what it is made from, for the row's details: the file it follows, or the voice it speaks with */
    const from = files[0]?.name ?? given?.name ?? mine.find((voice) => voice.id === voiceId)?.name ?? '';
    setRuns((list) => [{ id, name: called, state: 'running', summary: t(`audioWork.mode.${mode.word}`), ...(mode.verb ? { verb: mode.verb } : {}), ...(from ? { from } : {}), ...(origin ? { origin } : {}) }, ...list]);
    if (!mode.voice) {
      try { sessionStorage.setItem(workbenchRunKey(domain, root), JSON.stringify({ taskId: taskRef.current, runId: id, name: called, at: Date.now(), ...(origin ? { origin } : {}) })); } catch { /* 记不住也只是回来时看不到这次进度 */ }
    }
    const url = mode.voice ? '/api/voices' : '/api/local-models/generate';
    const answer = await send(id, (signal) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }), origin);
    /* 续写的真实切点（X4）：fork 事件只有 {source, seed}，这里从请求值说 —— 「接在原歌第 N 秒后」 */
    if (answer?.path && aceSource && mode.mode === 'continue') {
      settle(id, { summary: `${t('audioWork.mode.continue')} · ${t('aiAudio.extend.done').replace('{n}', String(keepSeconds))}` });
    }
    if (answer?.path && mode.mode && onMade) {
      const durationMs = await lengthOf(answer.path);
      onMade({ path: answer.path, seconds, mode: mode.mode, ...(durationMs ? { durationMs } : {}), ...(origin ? { origin } : {}) });
    }
  };

  /* 本机生成：请服务端停下这次任务，轮询随即收起；云端音色：断掉请求 */
  const cancel = () => {
    const id = taskRef.current;
    if (id) {
      cancelled.current.add(id);
      void cancelLocalModelRun(id);
      return;
    }
    abort.current?.abort();
  };

  /** The same words again, for the run that failed. */
  const retry = (item: AudioResultItem) => {
    const again = replays.current.get(item.id);
    if (!again) return;
    settle(item.id, { state: 'running', error: undefined });
    again();
  };

  /** How long a made file is, as the server probes it: what the clip put on the timeline is given. */
  const lengthOf = async (path: string): Promise<number | undefined> => {
    if (!projectId) return undefined;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(path)}`);
      const body = await res.json().catch(() => null) as { duration?: number } | null;
      return typeof body?.duration === 'number' ? Math.round(body.duration * 1000) : undefined;
    } catch {
      return undefined;
    }
  };

  /** Put it on the film: one made now is already the project's; one of the older Saved ones is brought in first. */
  const addToFilm = (item: AudioResultItem) => {
    const at = item.path ?? item.play;
    if (!at || !onAdd) return;
    const origin = item.origin ?? recallAudioOrigin(item.path, item.play);
    void (async () => {
      let path = at;
      if (path.startsWith('saved/') && projectId) {
        const taken = await api.takeSaved(projectId, path).catch(() => null);
        if (!taken || !('path' in taken)) return;
        path = taken.path;
      }
      onAdd(path, item.durationMs ?? await lengthOf(path), origin);
    })();
  };

  const download = (item: AudioResultItem) => {
    const at = item.play ?? item.path;
    if (!at) return;
    const link = document.createElement('a');
    link.href = `/api/saved/file?path=${encodeURIComponent(at)}`;
    link.download = item.name;
    link.click();
  };

  const removeVoice = (voice: MyVoice) => {
    if (onRemoveVoice) { onRemoveVoice(voice); return; }
    void (async () => {
      await fetch(`/api/voices/${encodeURIComponent(voice.id)}`, { method: 'DELETE' }).catch(() => null);
      await readVoices();
    })();
  };

  /* what is listed: the runs of this session first, then what was made before, each file once */
  const listed = [...runs, ...results].filter((item, i, all) => all.findIndex((one) => keyOf(one) === keyOf(item)) === i);
  /* 每个页签只看自己这一类：音效页原来会列出「配音 2」，两栏各说一件事 */
  const shown = listed.filter((one) => !one.verb || one.verb === domain);
  const elsewhere = listed.length - shown.length;
  /* 选中的源歌与它的反查结果：有编号才能发（X16），带不带谱决定要不要 SheetSage2 的说明块 */
  const pickedInfo = songPath ? songInfo[songPath] : undefined;
  const pickedId = pickedInfo?.id ?? '';
  /* 复刻/续写只要有源歌就能生成（复刻还要一句新编曲风格）：不再拿参考音频挡按钮 */
  const filled = mode.voice ? Boolean(files[0])
    : aceSource
      ? Boolean(pickedId) && (mode.mode === 'continue' || Boolean(coverCaption.trim()))
    : (mode.verb === 'tts'
      ? Boolean(words.trim()) && Boolean(isBreeze ? breezeVoiceId : voiceId)
      : !mode.mode || Boolean(files[0] || given))
      && (!songs || Boolean(style.trim()));
  /* Breeze 的状态行：就绪 / 加载中 x% / 未启动 / 未找到 / 失败 */
  const breezeState = !breeze ? 'loading' as const
    : breeze.error ? 'failed' as const
      : breeze.ready ? 'ready' as const
        : breeze.loading ? 'loading' as const
          : breeze.configured ? 'stopped' as const : 'missing' as const;
  const breezeText = !breeze ? ''
    : breezeState === 'failed' ? t('audioWork.breeze.status.failed')
      : breezeState === 'ready' ? t('audioWork.breeze.status.ready')
        : breezeState === 'loading' ? `${t('audioWork.breeze.status.loading')}${breeze.progress === null ? '…' : ` ${Math.round(breeze.progress * 100)}%`}`
          : breezeState === 'stopped' ? t('audioWork.breeze.status.stopped') : t('audioWork.breeze.status.missing');
  const breezeTone = !breeze ? 'bg-[var(--text-faint)]'
    : breezeState === 'failed' || breezeState === 'missing' ? 'bg-[var(--err)]'
      : breezeState === 'ready' ? 'bg-[var(--ok)]'
        : breezeState === 'loading' ? 'bg-[var(--accent)]' : 'border border-[var(--text-faint)]';
  const about = mode.id;

  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-col">
      {/* above: 生成 or this computer's own sounds, then the modes of this kind and the model they are made with */}
      <div className="shrink-0 border-b border-[var(--border)] px-3 pb-2 pt-2.5">
        {tabs.length > 1 ? (
          <div className="mb-1.5 flex items-center gap-0.5" role="tablist">
            {tabs.map((one) => (
              <button key={one} type="button" role="tab" aria-selected={source === one}
                onClick={() => { setSource(one); setProblem(null); }}
                className={`h-6 rounded-[6px] px-2.5 text-[12px] font-medium transition ${source === one ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {t(`audioWork.source.${one}`)}
              </button>
            ))}
          </div>
        ) : null}
        {source === 'make' ? (
          <>
            {modes.length > 1 ? (
              /* the modes used to stand as four tabs of their own, a whole row for a choice made once: they sit in a
                 ⋯ menu now, and the row names the one in force beside it, so the state still reads at a glance */
              <div className="flex items-center justify-between gap-2">
                <span data-audio-mode-current="" className="min-w-0 truncate text-[11px] font-medium text-[var(--text-muted)]">
                  {t(`audioWork.mode.${mode.word}`)}
                </span>
                <Popover open={modesOpen} onOpenChange={setModesOpen} placement="auto" align="end"
                  trigger={(
                    <button type="button" data-audio-modes-toggle="" aria-label={t('audioWork.modeMenu')}
                      aria-haspopup="listbox" aria-expanded={modesOpen}
                      className={`grid h-6 w-6 shrink-0 place-items-center rounded-[6px] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${modesOpen ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>
                      <MoreHorizontal size={14} aria-hidden />
                    </button>
                  )}>
                  <div role="listbox" aria-label={t('audioWork.modeMenu')}
                    className="min-w-[168px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]">
                    {modes.map((one) => {
                      const off = aceModeOff(one.id);
                      const chosen = one.id === mode.id;
                      return (
                        <button key={one.id} type="button" role="option" data-audio-mode={one.id}
                          aria-selected={chosen} aria-disabled={off || undefined}
                          disabled={off} title={off ? t('aiAudio.acemusicModesOff') : undefined}
                          onClick={() => { if (off) return; setModeId(one.id); setProblem(null); setFiles([]); setModesOpen(false); }}
                          className={`flex h-7 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] transition ${off ? 'cursor-not-allowed text-[var(--text-faint)]' : chosen ? 'text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
                          <span className="min-w-0 flex-1 truncate">{t(`audioWork.mode.${one.word}`)}</span>
                          {chosen ? <Check size={12} aria-hidden className="shrink-0 text-[var(--accent)]" /> : null}
                        </button>
                      );
                    })}
                  </div>
                </Popover>
              </div>
            ) : null}
            {aceChosen ? (
              <p data-ace-modes-off="" className="mt-1.5 text-[11px] leading-snug text-[var(--text-faint)]">
                {t('aiAudio.acemusicModesOff')}
              </p>
            ) : null}
            <div className="mt-1.5">
              <AudioModelBar kind={mode.kind} onOpenSettings={onOpenSettings} />
            </div>
          </>
        ) : null}
      </div>

      {source === 'shelf' && domain === 'tts' ? (
        /* 配音的「本机素材」是本机音色与本机做好的配音，不是音效库（此前误挂 scope='sfx' 的 SfxLibraryPanel） */
        <div data-tts-shelf="" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="mb-1.5 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.voices.title')}</div>
          <MyVoices voices={mine} onMake={onMakeVoice ?? (() => { setSource('make'); setModeId('clone'); })} onRemove={removeVoice} />
          <div className="mb-2 mt-5 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.results')}</div>
          <AudioResultList domain="tts" audioPlayer={audioPlayer} items={shown} folders={shelf} onFoldersChange={changeShelf} favorites={favorites} onAdd={onAdd ? addToFilm : undefined} projectId={projectId}
            onDownload={download} onFavorite={(id) => setFavorites((kept) => (kept.includes(id) ? kept.filter((one) => one !== id) : [...kept, id]))}
            onRetry={retry} onCancel={cancel} onDetails={() => {}} />
        </div>
      ) : source === 'shelf' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <SfxLibraryPanel
            audioPlayer={audioPlayer}
            scope={domain === 'music' ? 'music' : 'sfx'}
            onAdd={onAdd ? (asset) => onAdd(asset.path, asset.duration > 0 ? Math.round(asset.duration * 1000) : undefined) : undefined}
          />
        </div>
      ) : source === 'online' && domain === 'music' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <OnlineMusicPanel folder={root} projectId={projectId} onAdd={onAdd} onGenerated={() => setMade((n) => n + 1)} initial={onlineStart ?? undefined} />
        </div>
      ) : source === 'script' && domain === 'tts' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <DubScriptPanel
            folder={root}
            projectId={projectId}
            model={chosenModel}
            ttsModels={(() => {
              const fromEngines = (engines ?? []).filter((e) => e.kinds.includes('tts')).map((e) => ({ id: e.id, name: e.name }));
              const fromFolders = (folders?.tts?.models ?? []).map((m) => ({ id: m.id, name: m.name || m.id }));
              const all = [...fromEngines, ...fromFolders];
              return all.length ? all : (chosenModel ? [{ id: chosenModel, name: chosenModel }] : undefined);
            })()}
            myVoices={mine}
            onMakeVoice={() => { setSource('make'); setModeId('clone'); setProblem(null); }}
            onOpenSettings={onOpenSettings}
            onPlaceScript={onPlaceScript}
          />
        </div>
      ) : (
      /* the work: what is asked for on the left, what came of it on the right — two columns only when this
          drawer itself is wide enough (a viewport breakpoint would split a 320px drawer in two on a wide screen),
          and one scrolling column when docked at the bottom, where height is what is short */
      <div className={stacked
        ? 'flex min-h-0 flex-1 flex-col gap-px overflow-y-auto bg-[var(--border)]'
        : 'grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-px overflow-y-auto bg-[var(--border)] @[560px]:grid-cols-2 @[560px]:grid-rows-1'}>
        <div className={stacked ? 'min-h-0 min-w-0 shrink-0 bg-[var(--bg-panel)]' : 'min-h-0 min-w-0 overflow-y-auto bg-[var(--bg-panel)]'}>
          {mode.panel ? (
            /* the modes the server answers keep their own panel: the same request, the same cancel */
            <AiGeneratePanel
              verb={domain === 'music' ? 'music' : 'sfx'}
              folder={folder ?? undefined}
              projectId={projectId}
              onAdd={onAdd ? (path, durationMs, origin) => onAdd(path, durationMs, origin ?? recallAudioOrigin(path)) : undefined}
              onGenerated={(path, origin) => { rememberAudioOrigin(path, origin); setMade((n) => n + 1); }}
              initialPrompt={panelPrefill ?? undefined}
              onOpenSettings={onOpenSettings}
            />
          ) : (
            <div className="flex flex-col px-3 pb-4 pt-3">
              {/* N2：音乐三模式只保留最下方的「风格」，不再有「要做什么」文字框；配音与音色复刻照旧 */}
              {mode.voice ? (
                <>
                  <label className={LABEL} htmlFor={`audio-work-${domain}-${mode.id}`}>{t('audioWork.cloneName')}</label>
                  <input id={`audio-work-${domain}-${mode.id}`} value={name} onChange={(e) => setName(e.target.value)}
                    placeholder={t('audioWork.cloneNameHint')} className={`${FIELD} mt-1`} />
                </>
              ) : mode.verb === 'tts' ? (
                <>
                  <label className={LABEL} htmlFor={`audio-work-${domain}-${mode.id}`}>{t('audioWork.text')}</label>
                  <textarea id={`audio-work-${domain}-${mode.id}`} ref={wordsRef} rows={3} value={words} onChange={(e) => setWords(e.target.value)}
                    placeholder={t('audioWork.textHint')} className={`${FIELD} mt-1 resize-none leading-relaxed`} />
                  <InsertToolbar target={wordsRef} value={words} onChange={setWords} className="mt-2" />
                </>
              ) : null}
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t(`audioWork.about.${about}`)}</p>

              {/* ACE Music 的复刻/续写：源歌从本机生成过的歌里挑（带谱的默认选，无谱的标出来但不自动选，Q1）。
                  X16：查不到编号要明说「这首没有 ACE 编号」，指向重新生成，不许静默。 */}
              {aceSource ? (
                <div className="mt-3" data-ace-source-block="">
                  <label className={LABEL} htmlFor="audio-work-ace-song">
                    {t(mode.mode === 'clone' ? 'aiAudio.cover.sourceLabel' : 'aiAudio.extend.sourceLabel')}
                  </label>
                  {results.length ? (
                    <select id="audio-work-ace-song" data-ace-source="" value={songPath}
                      onChange={(e) => { setSongPath(e.target.value); setProblem(null); }} className={`${FIELD} mt-1`}>
                      <option value="">{t('aiAudio.cover.noSource')}</option>
                      {[...results].sort((a, b) =>
                        (songInfo[b.play ?? '']?.hasScore === true ? 1 : 0) - (songInfo[a.play ?? '']?.hasScore === true ? 1 : 0)).map((one) => {
                        const said = songInfo[one.play ?? ''];
                        const saidLabel = [one.name,
                          ...(said?.duration ? [`${Math.round(said.duration)} s`] : []),
                          ...(said === undefined ? [] : [said === null
                            ? t('aiAudio.cover.external')
                            : said.hasScore ? t('aiAudio.cover.hasScore') : t('aiAudio.cover.noScore')]),
                        ].join(' · ');
                        return <option key={one.id} value={one.play ?? ''}>{saidLabel}</option>;
                      })}
                    </select>
                  ) : (
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.cover.noSource')}</p>
                  )}
                  {songPath && pickedInfo === null ? (
                    <p data-ace-source-missing="" className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('aiAudio.cover.sourceMissing')}</p>
                  ) : null}
                  {/* 源是无谱的歌：复刻它要先转谱（SheetSage2）。许可与代价必须说清，不许「点了再说」（X2） */}
                  {songPath && pickedInfo?.hasScore === false && mode.mode === 'clone' ? (
                    <div data-sheetsage2-block="" className="mt-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      <div className="font-medium text-[var(--text)]">{t('aiAudio.cover.sheetsage2Title')}</div>
                      <p className="mt-1">{t('aiAudio.cover.sheetsage2Body')}</p>
                      {sheetsage2?.ready ? <p className="mt-1 text-[var(--ok)]">{t('aiAudio.cover.sheetsage2Ready')}</p> : null}
                      {onOpenSettings ? (
                        <button type="button" data-sheetsage2-setup="" onClick={onOpenSettings}
                          className="mt-1.5 rounded-[6px] border border-[var(--border)] px-2 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                          {t('aiAudio.cover.sheetsage2Setup')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 复刻：新的编曲风格（必填，原歌 caption 已预填，允许清空）＋「沿用原歌词」（默认开）＋沿用原长度（只读） */}
              {aceSource && mode.mode === 'clone' ? (
                <div className="mt-3" data-ace-cover-form="">
                  <label className={LABEL} htmlFor="audio-work-ace-caption">{t('aiAudio.cover.captionLabel')}</label>
                  <input id="audio-work-ace-caption" data-ace-caption="" value={coverCaption}
                    onChange={(e) => setCoverCaption(e.target.value)} className={`${FIELD} mt-1`} />
                  <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]" data-ace-keep-lyrics="">
                    <input type="checkbox" checked={keepLyrics} onChange={(e) => setKeepLyrics(e.target.checked)}
                      className="size-3.5 accent-[var(--accent)]" />
                    {t('aiAudio.cover.keepLyrics')}
                  </label>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">
                    {t('aiAudio.cover.keepLength')}
                    {pickedInfo?.duration ? ` · ${t('aiAudio.result.seconds').replace('{n}', String(Math.round(pickedInfo.duration)))}` : ''}
                  </p>
                </div>
              ) : null}

              {/* 续写：保留前 N 秒（默认 30，5–600）＋ 切点取整提示（X4：说在前面，不让人对不上秒数） */}
              {aceSource && mode.mode === 'continue' ? (
                <div className="mt-3" data-ace-continue-form="">
                  <label className={LABEL} htmlFor="audio-work-ace-keep">{t('aiAudio.extend.keepSeconds').replace('{n}', String(keepSeconds))}</label>
                  <input id="audio-work-ace-keep" data-ace-keep-seconds="" type="number" inputMode="numeric" min={5} max={600}
                    value={keepSecondsText} onChange={(e) => setKeepSecondsText(e.target.value)}
                    onBlur={() => setKeepSecondsText(String(keepSeconds))} className={`${FIELD} mt-1 w-[88px] tabular-nums`} />
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.extend.keepHint')}</p>
                </div>
              ) : null}

              {/* the reference a clip's menu brought in: visible, and clearable without touching the prompt */}
              {given && !files.length && !aceSource ? (
                <div className="mt-3 flex items-center gap-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] text-[var(--text)]">{given.name}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">{t('audioWork.reference.fromTimeline')}</div>
                  </div>
                  <button type="button" onClick={() => setGiven(null)}
                    className="shrink-0 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                    {t('audioWork.reference.clear')}
                  </button>
                </div>
              ) : null}

              {/* what it takes: a sample of a voice, or a piece of audio to follow (ACE 的复刻/续写不要参考音频) */}
              {mode.purpose && !aceSource ? (
                <div className="mt-3">
                  <AudioDropZone purpose={purpose} purposes={[mode.purpose]} value={files} onChange={setFiles} />
                </div>
              ) : null}
              {mode.mode && !aceSource && !files.length && !given ? (
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('audioWork.reference.missing')}</p>
              ) : null}
              {/* Breeze clones from the sample itself (zero-shot): say what its reference wants before a drop is made */}
              {mode.voice && chosenModel === 'breeze_tts_2' ? (
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.clone.breezeHint')}</p>
              ) : null}

              {/* the voice to speak with: Breeze's own voices, or one of the ones this computer has cloned */}
              {mode.verb === 'tts' ? (
                isBreeze ? (
                  <>
                    {/* Breeze 的侧车状态：未就绪时每 2 秒问一次（上面的 effect），失败原因原样显示，可重试 */}
                    <div className="mt-3 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${breezeTone}`} />
                        <span className="text-[12px] text-[var(--text)]">{breezeText || '…'}</span>
                        {breeze?.configured && breeze?.error ? (
                          <button type="button" onClick={() => void startBreeze()} disabled={breezeStarting}
                            className="rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                            {t('audioWork.breeze.retry')}
                          </button>
                        ) : null}
                      </div>
                      {breeze?.loading ? (
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-pressed)]">
                          <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round((breeze.progress ?? 0) * 100)}%` }} />
                        </div>
                      ) : null}
                      {breeze?.error ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{breeze.error}</p> : null}
                      {breeze && !breeze.configured ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{breeze.message}</p> : null}
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.breeze.license')}</p>
                    </div>
                    <div className="mt-3">
                      <div className={LABEL}>{t('audioWork.breeze.voice')}</div>
                      {breezeVoices === null ? <p className="mt-1 text-[12px] text-[var(--text-faint)]">…</p>
                        : <BreezeVoicePicker voices={breezeChoices} value={breezeVoiceId} onChange={setBreezeVoiceId} />}
                      {breezeVoices !== null && breezeChoices.length === 0 ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('audioWork.breeze.voiceEmpty')}</p> : null}
                    </div>
                    <div className="mt-3">
                      <label className={LABEL} htmlFor="audio-work-breeze-instruction">{t('audioWork.breeze.instruction')}</label>
                      <textarea id="audio-work-breeze-instruction" rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)}
                        placeholder={t('audioWork.breeze.instructionHint')} className={`${FIELD} mt-1 resize-none leading-relaxed`} />
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.breeze.events')}</p>
                    </div>
                  </>
                ) : (
                  <div className="mt-3">
                    <label className={LABEL} htmlFor="audio-work-voice">{t('audioWork.voice')}</label>
                    {mine.length ? (
                      <select id="audio-work-voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className={`${FIELD} mt-1`}>
                        {mine.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                      </select>
                    ) : voicesLoading ? (
                      <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-faint)]">…</p>
                    ) : (
                      <p className="mt-1 text-[12px] leading-relaxed text-[var(--err)]">{t('audioWork.voices.none')}</p>
                    )}
                    {!voiceId && mine.length ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('audioWork.voices.none')}</p> : null}
                  </div>
                )
              ) : null}

              {/* how long: a piece of music, a sound effect, or the part added behind a continued one.
                  yue2 fixes a song's length in its engine, so the field goes away for it; ACE 的复刻/续写
                  长度由源歌与切点决定，秒数框也不出现。 */}
              {mode.verb === 'music' && songs ? (
                <p className="mt-3 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.yue2Fixed')}</p>
              ) : (mode.verb === 'music' || mode.verb === 'sfx') && !aceSource ? (
                <div className="mt-3 flex items-end gap-2">
                  <div className="shrink-0">
                    <label className={LABEL} htmlFor="audio-work-seconds">{t('aiAudio.seconds')}</label>
                    <input id="audio-work-seconds" type="number" inputMode="decimal" min={limits.min} max={limits.max}
                      step={mode.verb === 'music' ? 1 : 0.5} value={secondsText} onChange={(e) => setSecondsText(e.target.value)}
                      onBlur={() => setSecondsText(String(seconds))} className={`${FIELD} mt-1 w-[88px] tabular-nums`} />
                  </div>
                  <span className="pb-1 text-[11px] tabular-nums text-[var(--text-faint)]">{limits.min}–{limits.max} s</span>
                </div>
              ) : null}

              {/* a new style is said in words: the engine takes no style reference audio (§3.3). A yue2 song needs the
                  same words in every mode — its engine refuses one without them — so the field follows the model's
                  family, not only the restyle mode; ace_step's restyle keeps its own obligatory field. */}
              {styleNeeded ? (
                <>
                  <label className={`${LABEL} mt-3`} htmlFor="audio-work-style">{songs ? t('audioWork.style.label') : t('aiAudio.style')}</label>
                  <input id="audio-work-style" value={style} onChange={(e) => setStyle(e.target.value)}
                    placeholder={songs ? t('aiAudio.stylePlaceholder') : t('aiAudio.styleHint')} className={`${FIELD} mt-1`} />
                  {songs ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.style.note')}</p> : null}
                  {songs && mode.mode === undefined ? (
                    <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]">
                      <input type="checkbox" checked={instrumental} onChange={(e) => setInstrumental(e.target.checked)}
                        className="size-3.5 accent-[var(--accent)]" />
                      {t('audioWork.instrumental')}
                    </label>
                  ) : null}
                </>
              ) : null}

              {mode.live ? null : (
                <div className="mt-3 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
                  {t('audioWork.contract.pending')}
                </div>
              )}
              {problem ? <p className="mt-2 text-[12px] leading-relaxed text-[var(--err)]">{problem}</p> : null}
              {busy ? (
                <GenProgress pct={live && live.pct > 0 ? live.pct : null}
                  fallback={t('aiAudio.stageRun')} note={live?.note ?? ''} />
              ) : null}
              {busy && wait && wait.deadlineAt - Date.now() <= 120_000 ? (
                <div className="mt-2 rounded-[8px] border border-[var(--border)] px-2.5 py-2 text-[12px] leading-relaxed">
                  <div className="text-[var(--text-muted)]">{t('aiAudio.slowLoad')}</div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <button type="button" onClick={() => void waitMore()} disabled={wait.extended >= wait.extendMax}
                      className="inline-flex h-6 items-center rounded-[6px] border border-[var(--border)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                      {t('aiAudio.waitMore')}
                    </button>
                    <span className="text-[11px] tabular-nums text-[var(--text-faint)]">
                      {t('aiAudio.waitsLeft').replace('{n}', String(Math.max(0, wait.extendMax - wait.extended)))}
                    </span>
                  </div>
                </div>
              ) : null}
              {songs && !style.trim() ? <p className="mt-2 text-[12px] leading-relaxed text-[var(--err)]">{t('audioWork.style.missing')}</p> : null}

              <div className="sticky bottom-0 z-10 -mx-3 mt-3 flex items-center gap-2 bg-[var(--bg-panel)] px-3 pb-1 pt-2">
                {busy ? (
                  <button type="button" onClick={cancel}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                    <Square size={11} fill="currentColor" />{t('audioWork.result.cancel')}
                  </button>
                ) : (
                  <button type="button" onClick={() => void generate()} disabled={!mode.live || !ready || !filled || !root || aceModeOff(mode.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--generate-border)] bg-[var(--generate-bg)] px-3 text-[12px] font-medium text-[var(--generate-fg)] transition hover:opacity-90 disabled:cursor-default disabled:opacity-40">
                    <Sparkles size={13} />{mode.verb === 'tts' ? t('audioWork.speak') : t('audioWork.generate')}
                  </button>
                )}
                {root ? null : <span className="text-[12px] text-[var(--err)]">{t('audioWork.noFolder')}</span>}
              </div>

              {domain === 'tts' ? (
                <div className="mt-5 border-t border-[var(--border)] pt-2.5">
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.voices.title')}</div>
                  {voicesLoading ? <p className="px-1 text-[12px] text-[var(--text-faint)]">…</p>
                    : <MyVoices voices={mine} onMake={onMakeVoice ?? (() => setModeId('clone'))} onRemove={removeVoice} />}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className={stacked ? 'min-h-0 min-w-0 shrink-0 bg-[var(--bg-panel)] px-3 py-3' : 'min-h-0 min-w-0 overflow-y-auto bg-[var(--bg-panel)] px-3 py-3'}>
          <div className="mb-2 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.results')}</div>
          {elsewhere > 0 ? (
            <div data-audio-results-elsewhere="" className="mb-2 text-[11px] leading-snug text-[var(--text-faint)]">
              {t('audioWork.resultsElsewhere').replace('{n}', String(elsewhere))}
            </div>
          ) : null}
          <AudioResultList domain={domain} audioPlayer={audioPlayer} items={shown} folders={shelf} onFoldersChange={changeShelf} favorites={favorites} onAdd={onAdd ? addToFilm : undefined} projectId={projectId}
            onDownload={download} onFavorite={(id) => setFavorites((kept) => (kept.includes(id) ? kept.filter((one) => one !== id) : [...kept, id]))}
            onRetry={retry} onCancel={cancel} onDetails={() => {}} />
        </div>
      </div>
      )}
    </div>
  );
}
