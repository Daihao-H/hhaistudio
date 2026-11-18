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
import { Sparkles, Square } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import type { AudioFileFacts, AudioPurpose } from '@/lib/audio-files';
import { studioHost } from '@/lib/host';
import { localStatusOf, useLocalModels, useVoiceEngines, voiceStatusOf, type LocalKind } from '@/lib/local-models';
import { AiGeneratePanel } from '../sfx/AiGeneratePanel';
import { AudioDropZone } from './AudioDropZone';
import { AudioModelBar } from './AudioModelBar';
import { AudioResultList, type AudioResultItem } from './AudioResultList';
import { MyVoices, myVoiceOf, type MyVoice, type ServerVoice } from './MyVoices';

export type AudioDomain = 'music' | 'sfx' | 'tts';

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

export function AudioWorkbench({ domain, folder, projectId, onOpenSettings, onAdd, myVoices, onMakeVoice, onRemoveVoice }: {
  domain: AudioDomain;
  /** the project's own folder: what is made lands in it (nothing is offered without one) */
  folder?: string | null;
  /** the project it is made in: a file of this computer is brought into it, and it is asked how long one is */
  projectId?: string | null;
  /** Settings → Services → Local services, where a model is made ready */
  onOpenSettings?: () => void;
  /** put a made thing on the film at the playhead */
  onAdd?: (path: string, durationMs?: number) => void;
  /** the voices this computer has cloned (read from the server here when it is not given) */
  myVoices?: MyVoice[];
  onMakeVoice?: () => void;
  onRemoveVoice?: (voice: MyVoice) => void;
}) {
  const t = useT();
  const { models } = useLocalModels();
  const engines = useVoiceEngines();
  const modes = MODES[domain];
  const [modeId, setModeId] = React.useState(() => LAST_MODE[domain] ?? modes[0]!.id);
  const mode = modes.find((m) => m.id === modeId) ?? modes[0]!;
  const [words, setWords] = React.useState('');
  const [style, setStyle] = React.useState('');
  const [secondsText, setSecondsText] = React.useState('');
  const [voiceId, setVoiceId] = React.useState('');
  const [name, setName] = React.useState('');
  const [files, setFiles] = React.useState<AudioFileFacts[]>([]);
  const [purpose, setPurpose] = React.useState<AudioPurpose>(mode.purpose ?? 'reference');
  const [results, setResults] = React.useState<AudioResultItem[]>([]);
  const [runs, setRuns] = React.useState<AudioResultItem[]>([]);
  const [favorites, setFavorites] = React.useState<string[]>([]);
  const [made, setMade] = React.useState(0);
  const [voices, setVoices] = React.useState<MyVoice[] | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* the request in flight, and how each run was asked (so that a failed one can be asked again) */
  const abort = React.useRef<AbortController | null>(null);
  const replays = React.useRef(new Map<string, () => void>());

  const root = (folder ?? '').trim();
  const limits = mode.verb === 'sfx' ? SECONDS.sfx : SECONDS.music;
  const seconds = within(Number(secondsText) || limits.start, limits.min, limits.max);
  const busy = runs.some((one) => one.state === 'running');
  /* the model it is made with: a mode whose model cannot run here is not offered as a button that fails (§4.2) */
  const ready = (mode.kind === 'tts' || mode.kind === 'clon' ? voiceStatusOf(engines, mode.kind) : localStatusOf(models, mode.kind)).status === 'ready';

  React.useEffect(() => { LAST_MODE[domain] = mode.id; }, [domain, mode.id]);
  /* a new mode takes its own purpose (the file it wants) */
  React.useEffect(() => { if (mode.purpose) setPurpose(mode.purpose); }, [mode.purpose]);
  /* its own length again, in the numbers of the verb it asks with (a continued one starts at the part it adds) */
  React.useEffect(() => {
    setSecondsText(String(mode.mode === 'continue' ? 15 : (mode.verb === 'sfx' ? SECONDS.sfx : SECONDS.music).start));
  }, [mode.verb, mode.mode]);
  /* a request still in when the panel goes stops the run too (the server aborts on the closed request) */
  React.useEffect(() => () => abort.current?.abort(), []);

  /* what has been made (the server's own list), asked again when something new lands */
  React.useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/saved/files', { cache: 'no-store' });
        const body = await res.json().catch(() => null) as { files?: Array<{ path?: unknown }> } | null;
        const list = (body?.files ?? [])
          .map((f) => (typeof f.path === 'string' ? f.path : ''))
          .filter((path) => path.startsWith(GENERATED))
          .map((path) => ({ id: path, path, play: path, name: path.slice(GENERATED.length), state: 'done' as const }))
          .reverse();
        setResults(list);
      } catch {
        setResults([]);
      }
    })();
  }, [made]);

  /* the voices of this computer: the server's list, read here so that the list and the voice picker agree */
  const readVoices = React.useCallback(async () => {
    if (myVoices) return;
    try {
      const res = await fetch('/api/voices', { cache: 'no-store' });
      const body = await res.json().catch(() => null) as { voices?: ServerVoice[] } | null;
      setVoices((body?.voices ?? []).map(myVoiceOf));
    } catch {
      setVoices([]);
    }
  }, [myVoices]);
  React.useEffect(() => { void readVoices(); }, [readVoices, made]);

  const mine = React.useMemo(() => myVoices ?? voices ?? [], [myVoices, voices]);
  /* the voice it speaks with: the first one, until another is picked — and never one that is no longer there */
  React.useEffect(() => {
    if (voiceId && mine.some((voice) => voice.id === voiceId)) return;
    setVoiceId(mine[0]?.id ?? '');
  }, [mine, voiceId]);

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
      /* a sample of this computer travels as bytes; one of the project is read where it already is */
      return sample.file
        ? { name: called, sample: await dataUrlOf(sample.file) }
        : { folder: root, name: called, reference: sample.path };
    }
    if (!words.trim()) return null;
    if (one.verb === 'tts') {
      if (!voiceId) return null;
      /* the contract names it `voiceId`, the server reads `voice`: both, so that either one changing alone still works */
      return { folder: root, verb: 'tts', text: words.trim(), voice: voiceId, voiceId };
    }
    const reference = one.mode && files[0] ? await referenceOf(files[0]) : '';
    if (one.mode && !reference) return null;
    return {
      folder: root,
      verb: one.verb,
      ...(one.mode ? { mode: one.mode } : {}),
      prompt: words.trim(),
      seconds,
      ...(one.mode === 'style' && style.trim() ? { style: style.trim() } : {}),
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
    } catch (e) {
      settle(id, { state: 'failed', error: controller.signal.aborted ? t('audioWork.result.cancelled') : (e instanceof Error && e.message ? e.message : String(e)) });
    } finally {
      abort.current = null;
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
    const id = `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const called = name.trim() || words.trim().slice(0, 60) || t(`audioWork.mode.${mode.word}`);
    /* what it is made from, for the row's details: the file it follows, or the voice it speaks with */
    const from = files[0]?.name ?? mine.find((voice) => voice.id === voiceId)?.name ?? '';
    setRuns((list) => [{ id, name: called, state: 'running', summary: t(`audioWork.mode.${mode.word}`), ...(from ? { from } : {}) }, ...list]);
    const url = mode.voice ? '/api/voices' : '/api/local-models/generate';
    await send(id, (signal) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }));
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
  const filled = mode.voice ? Boolean(files[0]) : Boolean(words.trim()) && (mode.verb === 'tts' ? Boolean(voiceId) : !mode.mode || Boolean(files[0]));
  const about = mode.id;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {/* above: the modes of this kind, and the model they are made with */}
      <div className="shrink-0 border-b border-[var(--border)] px-3 pb-2 pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-field)] p-0.5" role="tablist">
            {modes.map((one) => (
              <button key={one.id} type="button" role="tab" aria-selected={one.id === mode.id}
                onClick={() => { setModeId(one.id); setProblem(null); setFiles([]); }}
                className={`h-6 rounded-md px-2.5 text-[12px] font-medium transition ${one.id === mode.id ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {t(`audioWork.mode.${one.word}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-1.5">
          <AudioModelBar kind={mode.kind} onOpenSettings={onOpenSettings} />
        </div>
      </div>

      {/* the work: what is asked for on the left, what came of it on the right */}
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-px overflow-y-auto bg-[var(--border)] lg:grid-cols-2 lg:grid-rows-1">
        <div className="min-h-0 min-w-0 overflow-y-auto bg-[var(--bg-panel)]">
          {mode.panel ? (
            /* the modes the server answers keep their own panel: the same request, the same cancel */
            <AiGeneratePanel
              verb={domain === 'music' ? 'music' : 'sfx'}
              folder={folder ?? undefined}
              onGenerated={() => setMade((n) => n + 1)}
            />
          ) : (
            <div className="flex flex-col px-3 pb-4 pt-3">
              <label className={LABEL} htmlFor={`audio-work-${domain}-${mode.id}`}>
                {mode.verb === 'tts' ? t('audioWork.text') : mode.voice ? t('audioWork.cloneName') : t('audioWork.prompt')}
              </label>
              {mode.voice ? (
                <input id={`audio-work-${domain}-${mode.id}`} value={name} onChange={(e) => setName(e.target.value)}
                  placeholder={t('audioWork.cloneNameHint')} className={`${FIELD} mt-1`} />
              ) : (
                <textarea id={`audio-work-${domain}-${mode.id}`} rows={3} value={words} onChange={(e) => setWords(e.target.value)}
                  placeholder={mode.verb === 'tts' ? t('audioWork.textHint') : t('audioWork.promptHint')} className={`${FIELD} mt-1 resize-none leading-relaxed`} />
              )}
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t(`audioWork.about.${about}`)}</p>

              {/* what it takes: a sample of a voice, or a piece of audio to follow */}
              {mode.purpose ? (
                <div className="mt-3">
                  <AudioDropZone purpose={purpose} purposes={[mode.purpose]} value={files} onChange={setFiles} />
                </div>
              ) : null}

              {/* the voice to speak with: one of the ones this computer has cloned */}
              {mode.verb === 'tts' ? (
                <div className="mt-3">
                  <label className={LABEL} htmlFor="audio-work-voice">{t('audioWork.voice')}</label>
                  {mine.length ? (
                    <select id="audio-work-voice" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className={`${FIELD} mt-1`}>
                      {mine.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                    </select>
                  ) : (
                    <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">{t('audioWork.voices.none')}</p>
                  )}
                </div>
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

              {/* a new style is said in words: the engine takes no style reference audio (§3.3) */}
              {mode.mode === 'style' ? (
                <>
                  <label className={`${LABEL} mt-3`} htmlFor="audio-work-style">{t('aiAudio.style')}</label>
                  <input id="audio-work-style" value={style} onChange={(e) => setStyle(e.target.value)}
                    placeholder={t('aiAudio.styleHint')} className={`${FIELD} mt-1`} />
                </>
              ) : null}

              {mode.live ? null : (
                <div className="mt-3 rounded-lg bg-[var(--bg-field)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {t('audioWork.contract.pending')}
                </div>
              )}
              {problem ? <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--err)]">{problem}</p> : null}

              <div className="mt-3 flex items-center gap-2">
                {busy ? (
                  <button type="button" onClick={cancel}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                    <Square size={11} fill="currentColor" />{t('audioWork.result.cancel')}
                  </button>
                ) : (
                  <button type="button" onClick={() => void generate()} disabled={!mode.live || !ready || !filled || !root}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--on-accent)] hover:brightness-110 disabled:cursor-default disabled:opacity-40">
                    <Sparkles size={13} />{mode.verb === 'tts' ? t('audioWork.speak') : t('audioWork.generate')}
                  </button>
                )}
                {root ? null : <span className="text-[11.5px] text-[var(--err)]">{t('audioWork.noFolder')}</span>}
              </div>

              {domain === 'tts' ? (
                <div className="mt-5 border-t border-[var(--border)] pt-2.5">
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.voices.title')}</div>
                  <MyVoices voices={mine} onMake={onMakeVoice ?? (() => setModeId('clone'))} onRemove={removeVoice} />
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="min-h-0 min-w-0 overflow-y-auto bg-[var(--bg-panel)] px-3 py-3">
          <div className="mb-2 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.results')}</div>
          <AudioResultList items={shown} favorites={favorites} onAdd={onAdd ? addToFilm : undefined}
            onDownload={download} onFavorite={(id) => setFavorites((kept) => (kept.includes(id) ? kept.filter((one) => one !== id) : [...kept, id]))}
            onRetry={retry} onCancel={cancel} onDetails={() => {}} />
        </div>
      </div>
    </div>
  );
}
