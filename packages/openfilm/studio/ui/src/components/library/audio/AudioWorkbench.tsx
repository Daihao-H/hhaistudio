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
import { ChevronDown, Music2, Search, Sparkles, Square } from 'lucide-react';
import { api, type BreezeStatus, type BreezeVoice } from '@/api';
import { useT } from '@/i18n';
import type { AudioFileFacts, AudioPurpose } from '@/lib/audio-files';
import {
  GENERATED_PREFIX, readResultFolders, writeResultFolders, type AudioDomain, type ResultFolders,
} from '@/lib/audio-result-folders';
import { studioHost } from '@/lib/host';
import { localStatusOf, useLocalModelFolders, useLocalModels, useVoiceEngines, voiceStatusOf, type LocalKind } from '@/lib/local-models';
import { useProviders, modelChoiceHint } from '@/lib/providers';
import { AiGeneratePanel } from '../sfx/AiGeneratePanel';
import { SfxLibraryPanel } from '../sfx/SfxLibraryPanel';
import { AudioDropZone } from './AudioDropZone';
import { AudioModelBar } from './AudioModelBar';
import { AudioResultList, type AudioResultItem } from './AudioResultList';
import { InsertToolbar } from './InsertToolbar';
import { MyVoices, myVoiceOf, type MyVoice, type ServerVoice } from './MyVoices';

export type { AudioDomain };

/** A request from outside (a timeline clip's menu): open this mode with that piece of audio as its reference. */
export interface AudioWorkbenchInitial {
  domain: 'music';
  mode: 'remix' | 'continue';
  /** the project's own audio file (no `#t=` trim, never Saved's) */
  source: string;
  sourceName?: string;
}

/** What a run made, told to the page that opened the workbench (a continuation fills in behind its clip there). */
export interface AudioMade {
  path: string;
  durationMs?: number;
  seconds: number;
  mode: 'clone' | 'continue' | 'style';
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

/* what a run may take, in seconds: the numbers `openfilm get` itself holds each verb to */
const SECONDS: Record<'music' | 'sfx', { min: number; max: number; start: number }> = {
  music: { min: 3, max: 300, start: 30 },
  sfx: { min: 0.5, max: 22, start: 3 },
};

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'block text-[11.5px] font-medium text-[var(--text-faint)]';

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
        <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] shadow-lg">
          <div className="border-b border-[var(--border)] p-1.5">
            <div className="flex items-center gap-1.5 rounded-md bg-[var(--bg-field)] px-2">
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
                className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition ${i === at ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                <span className="min-w-0 flex-1 truncate text-[var(--text)]">{one.name}</span>
                {one.lang === 'clone' ? null : <span className="shrink-0 text-[11px] uppercase text-[var(--text-faint)]">{one.lang}</span>}
              </button>
            )) : (
              <p className="px-2 py-2 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.breeze.voiceEmpty')}</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AudioWorkbench({ domain, folder, projectId, onOpenSettings, onAdd, onMade, initial, myVoices, onMakeVoice, onRemoveVoice, stacked = false }: {
  domain: AudioDomain;
  /** the project's own folder: what is made lands in it (nothing is offered without one) */
  folder?: string | null;
  /** the project it is made in: a file of this computer is brought into it, and it is asked how long one is */
  projectId?: string | null;
  /** Settings → Services → Local services, where a model is made ready */
  onOpenSettings?: () => void;
  /** put a made thing on the film at the playhead */
  onAdd?: (path: string, durationMs?: number) => void;
  /** a made piece of music: the page opened from a clip uses it to fill in a continuation */
  onMade?: (made: AudioMade) => void;
  /** open on this mode, with this audio as the reference (a timeline clip's menu); applied once per object */
  initial?: AudioWorkbenchInitial;
  /** the voices this computer has cloned (read from the server here when it is not given) */
  myVoices?: MyVoice[];
  onMakeVoice?: () => void;
  onRemoveVoice?: (voice: MyVoice) => void;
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
  const [words, setWords] = React.useState('');
  const [style, setStyle] = React.useState('');
  const [secondsText, setSecondsText] = React.useState('');
  const [voiceId, setVoiceId] = React.useState('');
  const [name, setName] = React.useState('');
  const [files, setFiles] = React.useState<AudioFileFacts[]>([]);
  /* a reference brought in from a clip's menu: not a file of this computer, so it has no facts to check */
  const [given, setGiven] = React.useState<{ path: string; name: string } | null>(null);
  const [purpose, setPurpose] = React.useState<AudioPurpose>(mode.purpose ?? 'reference');
  const [results, setResults] = React.useState<AudioResultItem[]>([]);
  const [runs, setRuns] = React.useState<AudioResultItem[]>([]);
  /* the result list's own shape (lib/audio-result-folders): read for this project's root, written as it changes */
  const [shelf, setShelf] = React.useState<ResultFolders>(() => readResultFolders((folder ?? '').trim()));
  const shelfRoot = React.useRef((folder ?? '').trim());
  const [favorites, setFavorites] = React.useState<string[]>([]);
  const [made, setMade] = React.useState(0);
  /* N3：音乐主区的「本地音乐库」，入口在模式行「转风格」的右边；打开时占满主区 */
  const [libraryOpen, setLibraryOpen] = React.useState(false);
  const [voices, setVoices] = React.useState<MyVoice[] | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* Breeze TTS 2（本机 VoiceLab 侧车）：它的状态、音色与语气指令，只在模型是它时用 */
  const [breeze, setBreeze] = React.useState<BreezeStatus | null>(null);
  const [breezeVoices, setBreezeVoices] = React.useState<BreezeVoice[] | null>(null);
  const [breezeVoiceId, setBreezeVoiceId] = React.useState('');
  const [instruction, setInstruction] = React.useState('');
  const [breezeStarting, setBreezeStarting] = React.useState(false);
  /* the box the one-click tone / pause / filler snippets go into */
  const wordsRef = React.useRef<HTMLTextAreaElement | null>(null);
  /* the request in flight, and how each run was asked (so that a failed one can be asked again) */
  const abort = React.useRef<AbortController | null>(null);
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
  const busy = runs.some((one) => one.state === 'running');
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
        const res = await fetch(`/api/local-models/runs/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const data = await res.json() as { state?: string; deadlineAt?: number; extended?: number; extendMax?: number };
        if (stopped) return;
        setWait(data.state === 'running' && typeof data.deadlineAt === 'number'
          ? { deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 } : null);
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
      const res = await fetch(`/api/local-models/runs/${encodeURIComponent(id)}/extend`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const data = await res.json() as { ok?: boolean; deadlineAt?: number; extended?: number; extendMax?: number };
      if (data.ok && typeof data.deadlineAt === 'number') {
        setWait({ deadlineAt: data.deadlineAt, extended: data.extended ?? 0, extendMax: data.extendMax ?? 2 });
      }
    } catch { /* 加不上就按原时限结束 */ }
  };
  /* the model it is made with: a mode whose model cannot run here is not offered as a button that fails (§4.2) */
  const ready = (mode.kind === 'tts' || mode.kind === 'clon' ? voiceStatusOf(engines, mode.kind) : localStatusOf(models, mode.kind)).status === 'ready';
  /* the family of the music model chosen (providers first, else this kind's own selection, as AudioModelBar reads it):
     yue2 makes songs with vocals and its engine demands a style in every mode (src/local-audio.mjs), not only in the
     style-remix one; ace_step keeps working exactly as before. */
  const chosenModel = providers.state?.model[mode.kind] ?? modelChoiceHint(mode.kind) ?? folders?.[mode.kind]?.selected;
  const chosenScan = chosenModel ? (folders?.[mode.kind]?.models ?? []).find((one) => one.id === chosenModel) : undefined;
  const chosenLibrary = chosenModel && !chosenScan ? (models ?? []).find((one) => one.id === chosenModel) : undefined;
  const modelFamily = [chosenModel, chosenLibrary?.name, chosenScan?.name].filter(Boolean).join(' ').toLowerCase().replace(/[-_]+/g, '_');
  const songs = mode.kind === 'music' && modelFamily.includes('yue2');
  const styleNeeded = mode.mode === 'style' || songs;
  /* 配音选的是 Breeze TTS 2 时，表单换成它的音色、语气指令与侧车状态；其余模型完全保持原样 */
  const isBreeze = mode.verb === 'tts' && chosenModel === 'breeze_tts_2';
  const breezeReady = isBreeze && breeze?.ready === true;

  React.useEffect(() => { LAST_MODE[domain] = mode.id; }, [domain, mode.id]);
  /* a new mode takes its own purpose (the file it wants) */
  React.useEffect(() => { if (mode.purpose) setPurpose(mode.purpose); }, [mode.purpose]);
  /* its own length again, in the numbers of the verb it asks with (a continued one starts at the part it adds) */
  React.useEffect(() => {
    setSecondsText(String(mode.mode === 'continue' ? 15 : (mode.verb === 'sfx' ? SECONDS.sfx : SECONDS.music).start));
  }, [mode.verb, mode.mode]);
  /* a request still in when the panel goes stops the run too (the server aborts on the closed request) */
  React.useEffect(() => () => abort.current?.abort(), []);
  /* a clip's menu asked for this mode with its audio as the reference: applied once, when that request is a new one —
     never on every render, and never over words the person is already writing */
  const started = React.useRef<AudioWorkbenchInitial | null>(null);
  React.useEffect(() => {
    if (!initial || started.current === initial) return;
    started.current = initial;
    setModeId(initial.mode);
    setFiles([]);
    setGiven({ path: initial.source, name: initial.sourceName ?? basenameOf(initial.source) });
    setProblem(null);
  }, [initial]);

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
          .map((path) => ({ id: path, path, play: path, name: path.slice(GENERATED.length), state: 'done' as const }))
          .reverse();
        setResults(list);
      } catch {
        setResults([]);
      }
    })();
  }, [made, domain]);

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
    const reference = one.mode ? (files[0] ? await referenceOf(files[0]) : given?.path ?? '') : '';
    if (one.mode && !reference) return null;
    return {
      folder: root,
      verb: one.verb,
      ...(one.mode ? { mode: one.mode } : {}),
      ...(typed ? { prompt: typed } : {}),
      seconds,
      /* a yue2 song carries its style in every mode (its engine refuses one without it); ace_step only in a restyle */
      ...(style.trim() && (one.mode === 'style' || (one.verb === 'music' && songs)) ? { style: style.trim() } : {}),
      ...(one.mode ? { referenceAudio: reference } : {}),
    };
  };

  const settle = (id: string, patch: Partial<AudioResultItem>) => {
    setRuns((list) => list.map((one) => (one.id === id ? { ...one, ...patch } : one)));
  };

  /** One request, and what the list says of it: running until it answers, then made — or why not. */
  const send = async (id: string, ask: (signal: AbortSignal) => Promise<Response>) => {
    const controller = new AbortController();
    abort.current = controller;
    replays.current.set(id, () => void send(id, ask));
    try {
      const res = await ask(controller.signal);
      const answer = await res.json().catch(() => ({})) as { path?: string; saved?: string; error?: string; warnings?: string[] };
      if (!res.ok) throw new Error(answer.error ?? `HTTP ${res.status}`);
      /* a voice is not a file of the film: it is the voice list that changed, and it says so itself */
      if (mode.voice) setRuns((list) => list.filter((one) => one.id !== id));
      else settle(id, {
        state: 'done',
        path: answer.path,
        play: answer.saved ?? answer.path,
        ...(answer.path ? { name: answer.path.split('/').pop() ?? answer.path } : {}),
        summary: [t(`audioWork.mode.${mode.word}`), ...(answer.warnings ?? [])].join(' · '),
      });
      setMade((n) => n + 1);
      return answer;
    } catch (e) {
      settle(id, { state: 'failed', error: controller.signal.aborted ? t('audioWork.result.cancelled') : (e instanceof Error && e.message ? e.message : String(e)) });
      return null;
    } finally {
      abort.current = null;
      taskRef.current = null;
      setWait(null);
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
      body = { ...body, taskId: task };
      setWait(null);
    }
    const id = `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const called = name.trim() || words.trim().slice(0, 60) || t(`audioWork.mode.${mode.word}`);
    /* what it is made from, for the row's details: the file it follows, or the voice it speaks with */
    const from = files[0]?.name ?? given?.name ?? mine.find((voice) => voice.id === voiceId)?.name ?? '';
    setRuns((list) => [{ id, name: called, state: 'running', summary: t(`audioWork.mode.${mode.word}`), ...(mode.verb ? { verb: mode.verb } : {}), ...(from ? { from } : {}) }, ...list]);
    const url = mode.voice ? '/api/voices' : '/api/local-models/generate';
    const answer = await send(id, (signal) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }));
    if (answer?.path && mode.mode && onMade) {
      const durationMs = await lengthOf(answer.path);
      onMade({ path: answer.path, seconds, mode: mode.mode, ...(durationMs ? { durationMs } : {}) });
    }
  };

  const cancel = () => abort.current?.abort();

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
    const at = item.path;
    if (!at || !onAdd) return;
    void (async () => {
      let path = at;
      if (path.startsWith('saved/') && projectId) {
        const taken = await api.takeSaved(projectId, path).catch(() => null);
        if (!taken || !('path' in taken)) return;
        path = taken.path;
      }
      onAdd(path, await lengthOf(path));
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
  const shown = [...runs, ...results].filter((item, i, all) => all.findIndex((one) => keyOf(one) === keyOf(item)) === i);
  /* 复刻/续写/转风格只要有参考音频就能生成：文字框已去掉，不再拿空 prompt 挡住按钮 */
  const filled = mode.voice ? Boolean(files[0])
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
      {/* above: the modes of this kind, and the model they are made with */}
      <div className="shrink-0 border-b border-[var(--border)] px-3 pb-2 pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-[var(--bg-field)] p-0.5" role="tablist">
            {modes.map((one) => (
              <button key={one.id} type="button" role="tab" aria-selected={one.id === mode.id && !libraryOpen}
                onClick={() => { setModeId(one.id); setProblem(null); setFiles([]); setLibraryOpen(false); }}
                className={`h-6 rounded-md px-2.5 text-[12px] font-medium transition ${one.id === mode.id && !libraryOpen ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {t(`audioWork.mode.${one.word}`)}
              </button>
            ))}
          </div>
          {/* N3：本地音乐库的入口紧挨着「转风格」右边；与音效库共用同一套面板与交互 */}
          {domain === 'music' ? (
            <button type="button" aria-pressed={libraryOpen} onClick={() => setLibraryOpen((was) => !was)}
              className={`ml-auto inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition ${libraryOpen ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
              <Music2 size={12} />{t('audioWork.tab.musicLibrary')}
            </button>
          ) : null}
        </div>
        <div className="mt-1.5">
          <AudioModelBar kind={mode.kind} onOpenSettings={onOpenSettings} />
        </div>
      </div>

      {/* the work: what is asked for on the left, what came of it on the right — two columns only when this
          drawer itself is wide enough (a viewport breakpoint would split a 320px drawer in two on a wide screen),
          and one scrolling column when docked at the bottom, where height is what is short */}
      {libraryOpen ? (
        /* N3：本地音乐库——与「我的音效」同一套面板（波形、双视图、左键拖拽、预览框选），数据源独立 */
        <div className="min-h-0 flex-1 bg-[var(--bg-panel)]">
          <SfxLibraryPanel scope="music" onAdd={(asset) => onAdd?.(asset.path, asset.duration > 0 ? Math.round(asset.duration * 1000) : undefined)} />
        </div>
      ) : (
      <div className={stacked
        ? 'flex min-h-0 flex-1 flex-col gap-px overflow-y-auto bg-[var(--border)]'
        : 'grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-px overflow-y-auto bg-[var(--border)] @[560px]:grid-cols-2 @[560px]:grid-rows-1'}>
        <div className={stacked ? 'min-h-0 min-w-0 shrink-0 bg-[var(--bg-panel)]' : 'min-h-0 min-w-0 overflow-y-auto bg-[var(--bg-panel)]'}>
          {mode.panel ? (
            /* the modes the server answers keep their own panel: the same request, the same cancel */
            <AiGeneratePanel
              verb={domain === 'music' ? 'music' : 'sfx'}
              folder={folder ?? undefined}
              onGenerated={() => setMade((n) => n + 1)}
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

              {/* the reference a clip's menu brought in: visible, and clearable without touching the prompt */}
              {given && !files.length ? (
                <div className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--bg-field)] px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] text-[var(--text)]">{given.name}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">{t('audioWork.reference.fromTimeline')}</div>
                  </div>
                  <button type="button" onClick={() => setGiven(null)}
                    className="shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                    {t('audioWork.reference.clear')}
                  </button>
                </div>
              ) : null}

              {/* what it takes: a sample of a voice, or a piece of audio to follow */}
              {mode.purpose ? (
                <div className="mt-3">
                  <AudioDropZone purpose={purpose} purposes={[mode.purpose]} value={files} onChange={setFiles} />
                </div>
              ) : null}
              {mode.mode && !files.length && !given ? (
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
                    <div className="mt-3 rounded-lg bg-[var(--bg-field)] px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${breezeTone}`} />
                        <span className="text-[11.5px] text-[var(--text)]">{breezeText || '…'}</span>
                        {breeze?.configured && !breeze.ready && !breeze.loading ? (
                          <button type="button" onClick={() => void startBreeze()} disabled={breezeStarting}
                            className="rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                            {breeze?.error ? t('audioWork.breeze.retry') : t('audioWork.breeze.start')}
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
                      {breezeVoices === null ? <p className="mt-1 text-[11.5px] text-[var(--text-faint)]">…</p>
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
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-faint)]">…</p>
                    ) : (
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--err)]">{t('audioWork.voices.none')}</p>
                    )}
                    {!voiceId && mine.length ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('audioWork.voices.none')}</p> : null}
                  </div>
                )
              ) : null}

              {/* how long: a piece of music, a sound effect, or the part added behind a continued one */}
              {mode.verb === 'music' || mode.verb === 'sfx' ? (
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
                </>
              ) : null}

              {mode.live ? null : (
                <div className="mt-3 rounded-lg bg-[var(--bg-field)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {t('audioWork.contract.pending')}
                </div>
              )}
              {problem ? <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--err)]">{problem}</p> : null}
              {busy && wait && wait.deadlineAt - Date.now() <= 120_000 ? (
                <div className="mt-2 rounded-lg border border-[var(--border)] px-2.5 py-2 text-[11.5px] leading-relaxed">
                  <div className="text-[var(--text-muted)]">{t('aiAudio.slowLoad')}</div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <button type="button" onClick={() => void waitMore()} disabled={wait.extended >= wait.extendMax}
                      className="inline-flex h-6 items-center rounded border border-[var(--border)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                      {t('aiAudio.waitMore')}
                    </button>
                    <span className="text-[11px] tabular-nums text-[var(--text-faint)]">
                      {t('aiAudio.waitsLeft').replace('{n}', String(Math.max(0, wait.extendMax - wait.extended)))}
                    </span>
                  </div>
                </div>
              ) : null}
              {songs && !style.trim() ? <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--err)]">{t('audioWork.style.missing')}</p> : null}

              <div className="sticky bottom-0 z-10 -mx-3 mt-3 flex items-center gap-2 bg-[var(--bg-panel)] px-3 pb-1 pt-2">
                {busy ? (
                  <button type="button" onClick={cancel}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                    <Square size={11} fill="currentColor" />{t('audioWork.result.cancel')}
                  </button>
                ) : (
                  <button type="button" onClick={() => void generate()} disabled={!mode.live || !ready || !filled || !root || (isBreeze && !breezeReady)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--on-accent)] hover:brightness-110 disabled:cursor-default disabled:opacity-40">
                    <Sparkles size={13} />{mode.verb === 'tts' ? t('audioWork.speak') : t('audioWork.generate')}
                  </button>
                )}
                {isBreeze && !breezeReady ? <span className="text-[11px] leading-snug text-[var(--text-faint)]">{t('audioWork.breeze.disabled')}</span> : null}
                {root ? null : <span className="text-[11.5px] text-[var(--err)]">{t('audioWork.noFolder')}</span>}
              </div>

              {domain === 'tts' ? (
                <div className="mt-5 border-t border-[var(--border)] pt-2.5">
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.voices.title')}</div>
                  {voicesLoading ? <p className="px-1 text-[11.5px] text-[var(--text-faint)]">…</p>
                    : <MyVoices voices={mine} onMake={onMakeVoice ?? (() => setModeId('clone'))} onRemove={removeVoice} />}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className={stacked ? 'min-h-0 min-w-0 shrink-0 bg-[var(--bg-panel)] px-3 py-3' : 'min-h-0 min-w-0 overflow-y-auto bg-[var(--bg-panel)] px-3 py-3'}>
          <div className="mb-2 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.results')}</div>
          <AudioResultList items={shown} folders={shelf} onFoldersChange={changeShelf} favorites={favorites} onAdd={onAdd ? addToFilm : undefined}
            onDownload={download} onFavorite={(id) => setFavorites((kept) => (kept.includes(id) ? kept.filter((one) => one !== id) : [...kept, id]))}
            onRetry={retry} onCancel={cancel} onDetails={() => {}} />
        </div>
      </div>
      )}
    </div>
  );
}
