/** Doubao Seed Audio 1.5 workbench: source and prompt on the left, results and history on the right. */
import React from 'react';
import { Check, Clock3, Film, LoaderCircle, Sparkles } from 'lucide-react';
import { api, receiptOf, type MediaFile } from '@/api';
import { Toast, useToast } from '../../Toast';
import { useT } from '@/i18n';
import { useProviders } from '@/lib/providers';
import { useMediaPresence } from '../../ai/media-presence';
import {
  applySeedAudioInitial, emptySeedAudioForm, insertSeedAudioOnce, receiptPaths, refAudioLabel, seedAudioArgs, seedAudioBackfillPaths, seedAudioPlacement, seedAudioReady, seedAudioRunSource,
  SEED_AUDIO_FORMATS, SEED_AUDIO_LANGUAGES, SEED_AUDIO_MODES,
  type SeedAudioForm, type SeedAudioInitial, type SeedAudioMode, type SeedAudioPlacement, type SeedAudioTimelineSource,
} from '@/lib/seed-audio';
import type { AudioOrigin } from '@/lib/audio-node/audio-node-meta';
import { rememberAudioOrigin, seedAudioOriginOf } from '@/lib/audio-node/audio-origin';

const FIELD = 'w-full rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'mb-1 block text-[12px] font-medium text-[var(--text-faint)]';

type Result = {
  id: string;
  createdAt: number;
  audios: { path: string; dur?: number }[];
  translated: { path: string }[];
  original: { path: string }[];
  video?: string;
  mode: SeedAudioMode;
  source: SeedAudioTimelineSource | null;
  backfilledPaths: string[];
  origin: AudioOrigin;
};

/** What a run made, told to the page that opened the drawer. */
export type SeedAudioMade = {
  path: string;
  mode: SeedAudioMode;
  durationMs?: number;
  source?: SeedAudioTimelineSource | null;
  origin?: AudioOrigin;
};

export function SeedAudioPanel({ folder, projectId, onAdd, onMade, onOpenSettings, stacked = false, timelineSources = [], automaticInsert = true, notify = true, initial }: {
  folder?: string | null;
  projectId?: string | null;
  /** Put an audio file on the film at the playhead, or at its source clip when a placement is given. */
  onAdd?: (path: string, durationMs?: number, placement?: SeedAudioPlacement, origin?: AudioOrigin) => void | Promise<boolean>;
  onMade?: (made: SeedAudioMade) => void;
  onOpenSettings?: (card?: string) => void;
  stacked?: boolean;
  timelineSources?: readonly SeedAudioTimelineSource[];
  /** whether a made sound is put on the film by itself; off where the page asks for a click (the AI page) */
  automaticInsert?: boolean;
  /** whether the panel says it landed; off where the page says it (the AI page's one toast) */
  notify?: boolean;
  /** An outside entry's prefill (mode + words); applied once per `n`, never on later renders. */
  initial?: SeedAudioInitial;
}) {
  const t = useT();
  const toast = useToast();
  const hook = useProviders();
  const provider = hook.state?.providers.find((p) => p.id === 'doubao-ark');
  const connected = Boolean(provider?.source);
  const root = (folder ?? '').trim();

  const [mode, setMode] = React.useState<SeedAudioMode>('text');
  const [forms, setForms] = React.useState<Record<SeedAudioMode, SeedAudioForm>>(() => ({
    text: emptySeedAudioForm(), dub: emptySeedAudioForm(), translate: emptySeedAudioForm(),
  }));
  const form = forms[mode];
  const change = <K extends keyof SeedAudioForm>(key: K, value: SeedAudioForm[K]) =>
    setForms((prior) => ({ ...prior, [mode]: { ...prior[mode], [key]: value } }));

  const [files, setFiles] = React.useState<MediaFile[]>([]);
  const [filmFolder, setFilmFolder] = React.useState('');
  React.useEffect(() => {
    if (!projectId) { setFiles([]); setFilmFolder(''); return; }
    let live = true;
    void api.files(projectId).then((listing) => { if (live) setFiles(listing.files); }, () => { if (live) setFiles([]); });
    void api.film(projectId).then((film) => { if (live) setFilmFolder(film.folder); }, () => { if (live) setFilmFolder(''); });
    return () => { live = false; };
  }, [projectId]);
  const videos = React.useMemo(() => files.filter((f) => f.kind === 'video'), [files]);
  const audios = React.useMemo(() => files.filter((f) => f.kind === 'audio'), [files]);
  const fileUrl = React.useCallback((path: string) => `${filmFolder}${path.split('/').map(encodeURIComponent).join('/')}`, [filmFolder]);

  const [selectedSourceIds, setSelectedSourceIds] = React.useState<Record<SeedAudioMode, string | null>>({ text: null, dub: null, translate: null });
  const selectedSource = timelineSources.find((source) => source.clipId === selectedSourceIds[mode]) ?? null;
  const [autoBackfill, setAutoBackfill] = React.useState(() => {
    try {
      if (!automaticInsert) return false;
      if (typeof localStorage === 'undefined') return true;
      return localStorage.getItem('openfilm.seedAudio.autoBackfill') !== '0';
    } catch { return automaticInsert; }
  });
  React.useEffect(() => {
    /* the choice is only kept where the panel offers it: a page that asks for a click must not change it */
    if (!automaticInsert) return;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem('openfilm.seedAudio.autoBackfill', autoBackfill ? '1' : '0'); }
    catch { /* a private window keeps the choice for this visit only */ }
  }, [autoBackfill, automaticInsert]);
  const chooseTimelineSource = (source: SeedAudioTimelineSource): void => {
    setSelectedSourceIds((prior) => ({ ...prior, [mode]: source.clipId }));
    change('video', source.path);
    change('videoUrl', '');
  };
  const clearTimelineSource = (): void => setSelectedSourceIds((prior) => ({ ...prior, [mode]: null }));

  const videoUrlField = () => (
    <label className="mt-2 block">
      <span className={LABEL}>{t('seedAudio.videoUrl')}</span>
      <input type="url" value={form.videoUrl} onChange={(e) => { change('videoUrl', e.target.value); if (e.target.value.trim()) clearTimelineSource(); }}
        placeholder="https://.../clip.mp4" className={FIELD} />
      <span className="mt-1 block text-[11px] leading-snug text-[var(--text-faint)]">{t('seedAudio.videoUrlHint')}</span>
    </label>
  );

  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const initialSeen = React.useRef(0);
  React.useEffect(() => {
    if (!initial || initial.n === initialSeen.current) return;
    initialSeen.current = initial.n;
    const nextMode = initial.mode;
    setMode(nextMode);
    setError(null);
    setForms((prior) => ({ ...prior, [nextMode]: applySeedAudioInitial(prior[nextMode], initial).form }));
    if (initial.video && !initial.videoUrl?.trim()) {
      const match = timelineSources.find((one) => one.path === initial.video);
      setSelectedSourceIds((prior) => ({ ...prior, [nextMode]: match?.clipId ?? null }));
    } else if (initial.videoUrl?.trim()) {
      setSelectedSourceIds((prior) => ({ ...prior, [nextMode]: null }));
    }
  }, [initial, timelineSources]);
  const [result, setResult] = React.useState<Result | null>(null);
  const [history, setHistory] = React.useState<Result[]>([]);
  const [subtitles, setSubtitles] = React.useState<Record<string, string>>({});
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);
  React.useEffect(() => {
    const paths = [...(result?.translated ?? []), ...(result?.original ?? [])].map((one) => one.path);
    if (!filmFolder || !paths.length) { setSubtitles({}); return; }
    let live = true;
    void Promise.all(paths.map(async (path) => {
      try {
        const res = await fetch(fileUrl(path), { cache: 'no-store' });
        return [path, res.ok ? await res.text() : ''] as const;
      } catch { return [path, ''] as const; }
    })).then((found) => { if (live) setSubtitles(Object.fromEntries(found)); });
    return () => { live = false; };
  }, [result, filmFolder, fileUrl]);

  const valid = seedAudioReady(mode, form, root, connected) && !running;
  const insertInFlight = React.useRef(new Set<string>());
  const insertedPaths = React.useRef(new Set<string>());
  const [inserting, setInserting] = React.useState<Set<string>>(() => new Set());
  /* whether each made sound is still there: one that was deleted is not offered */
  const present = useMediaPresence(projectId, result ? result.audios.map((one) => one.path) : []);

  const markBackfilled = (id: string, path: string): void => {
    const mark = (item: Result): Result => item.id === id
      ? { ...item, backfilledPaths: seedAudioBackfillPaths(item.backfilledPaths, path) } : item;
    setResult((prev) => prev ? mark(prev) : prev);
    setHistory((prev) => prev.map(mark));
  };
  const insert = async (path: string, dur: number | undefined, source: SeedAudioTimelineSource | null, automatic: boolean, origin?: AudioOrigin): Promise<boolean> => {
    if (!onAdd || insertInFlight.current.has(path) || insertedPaths.current.has(path)) return false;
    setInserting((prior) => new Set(prior).add(path));
    try {
      const ok = await insertSeedAudioOnce(insertInFlight.current, insertedPaths.current, path, onAdd,
        dur && dur > 0 ? Math.round(dur * 1000) : undefined, seedAudioPlacement(source), origin);
      if (!ok) {
        if (!automatic && notify) toast.showError(t('seedAudio.backfillFailed'));
        return false;
      }
      if (notify) toast.show(t(automatic ? 'seedAudio.backfilled' : 'seedAudio.inserted'));
      return true;
    } finally { setInserting((prior) => { const next = new Set(prior); next.delete(path); return next; }); }
  };
  const manualInsert = async (one: { path: string; dur?: number }): Promise<void> => {
    if (!result || result.backfilledPaths.includes(one.path) || inserting.has(one.path)) return;
    if (await insert(one.path, one.dur, result.source, false, result.origin)) markBackfilled(result.id, one.path);
  };

  const generate = async () => {
    if (!valid) return;
    setRunning(true);
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const out = `seed-audio-${Date.now()}`;
      const runForm = { ...form, refAudio: [...form.refAudio] };
      const runOrigin = seedAudioOriginOf(mode, runForm);
      const runSource = seedAudioRunSource(mode, runForm, selectedSource);
      const args = seedAudioArgs(mode, runForm, out, runSource);
      const text = await api.make(root, 'seed-audio', args, { via: 'doubao-ark' }, controller.signal);
      const receipt = receiptOf(text);
      const made: Result = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
        audios: receiptPaths(receipt.audios),
        translated: receiptPaths(receipt.subtitles).map((one) => ({ path: one.path })),
        original: receiptPaths(receipt.subtitles_source).map((one) => ({ path: one.path })),
        video: typeof receipt.video === 'string' ? receipt.video : undefined,
        mode,
        source: runSource,
        backfilledPaths: [],
        origin: runOrigin,
      };
      made.audios.forEach((one) => rememberAudioOrigin(one.path, runOrigin));
      setResult(made);
      setHistory((prev) => [made, ...prev].slice(0, 12));
      if (projectId) void api.files(projectId).then((listing) => setFiles(listing.files), () => {});
      toast.show(t('seedAudio.done'));
      if (made.audios[0]) {
        onMade?.({ path: made.audios[0].path, mode, durationMs: made.audios[0].dur, source: made.source, origin: runOrigin });
        if (autoBackfill) {
          const ok = await insert(made.audios[0].path, made.audios[0].dur, made.source, true, runOrigin);
          if (ok) markBackfilled(made.id, made.audios[0].path);
          else setError(t('seedAudio.backfillFailed'));
        }
      }
    } catch (e) {
      const why = e instanceof Error && e.message ? e.message : String(e);
      setError(controller.signal.aborted ? t('seedAudio.cancelled') : why);
      if (!controller.signal.aborted) toast.showError(t('seedAudio.failed'));
    } finally {
      abort.current = null;
      setRunning(false);
    }
  };

  return (
    <div className={`@container flex h-full min-h-0 min-w-0 flex-col ${stacked ? 'max-w-none' : ''}`}>
      <Toast toast={toast.current} />
      <header className="flex shrink-0 items-start gap-2 border-b border-[var(--border)] px-3 py-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-[var(--bg-field)] text-[var(--accent)]"><Sparkles size={16} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-[var(--text)]">{t('seedAudio.title')}</span>
            <span className="rounded-[6px] bg-[var(--accent)]/15 px-1.5 py-px text-[10px] font-bold tracking-wide text-[var(--accent)]">NEW</span>
          </div>
          <div className="text-[11px] leading-snug text-[var(--text-faint)]">{t('seedAudio.subtitle')}</div>
        </div>
      </header>

      <div className="flex shrink-0 gap-0.5 px-3 pt-2" role="tablist" aria-label={t('seedAudio.title')}>
        {SEED_AUDIO_MODES.map((one) => (
          <button key={one} type="button" role="tab" aria-selected={mode === one} onClick={() => { setMode(one); setError(null); }}
            className={`h-7 flex-1 rounded-[6px] px-2 text-[12px] font-medium transition ${mode === one ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            {t(`seedAudio.mode.${one}`)}
          </button>
        ))}
      </div>

      <div className={stacked
        ? 'flex min-h-0 flex-1 flex-col overflow-y-auto'
        : 'grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] overflow-hidden @[720px]:grid-cols-[minmax(0,1fr)_320px] @[720px]:grid-rows-1'}>
        <section className={stacked ? 'shrink-0 px-3 pb-4 pt-3' : 'min-h-0 overflow-y-auto px-3 pb-4 pt-3'}>
          {!connected ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] text-[var(--text-muted)]">
              <span className="min-w-0 flex-1">{t('seedAudio.connectHint').replace('{env}', provider?.env ?? 'ARK_API_KEY')}</span>
              <button type="button" onClick={() => onOpenSettings?.('doubao-ark')} className="rounded-[6px] border border-[var(--border-strong)] px-2 py-1 font-medium text-[var(--accent)] hover:border-[var(--accent)]">{t('seedAudio.connect')}</button>
            </div>
          ) : null}
          {!root ? <p className="mt-2 text-[12px] text-[var(--err)]">{t('seedAudio.needProject')}</p> : null}

          {mode !== 'translate' ? (
            <label className="mt-3 block">
              <span className={LABEL}>{t(mode === 'dub' ? 'seedAudio.script' : 'seedAudio.text')}</span>
              <textarea rows={stacked ? 4 : 6} value={form.text} onChange={(e) => change('text', e.target.value)}
                placeholder={t(mode === 'dub' ? 'seedAudio.scriptPlaceholder' : 'seedAudio.textPlaceholder')}
                className={`${FIELD} resize-y leading-relaxed`} />
              <span className="mt-1 block text-[11px] leading-snug text-[var(--text-faint)]">{t(mode === 'dub' ? 'seedAudio.scriptHint' : 'seedAudio.syntaxHint')}</span>
            </label>
          ) : null}

          {mode !== 'text' ? (
            <div className="mt-3 rounded-[8px] border border-[var(--border)] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className={LABEL}>{t('seedAudio.source')}</span>
                {selectedSource ? <span className="rounded-[6px] bg-[var(--accent)]/15 px-1.5 py-px text-[10px] font-medium text-[var(--accent)]">{t('seedAudio.fromTimeline')}</span> : null}
              </div>
              {timelineSources.length ? (
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[var(--text-muted)]">{t('seedAudio.timelineSource')}</span>
                  <select value={selectedSource?.clipId ?? ''} onChange={(e) => {
                    const source = timelineSources.find((one) => one.clipId === e.target.value) ?? null;
                    if (source) chooseTimelineSource(source); else clearTimelineSource();
                  }} className={FIELD}>
                    <option value="">{t('seedAudio.timelineSourceNone')}</option>
                    {timelineSources.map((source) => <option key={source.clipId} value={source.clipId}>{source.name} · {(source.durationMs / 1000).toFixed(1)}s</option>)}
                  </select>
                  <span className="mt-1 block text-[11px] leading-snug text-[var(--text-faint)]">{t('seedAudio.timelineSourceHint')}</span>
                </label>
              ) : null}
              <label className="mt-2 block">
                <span className={LABEL}>{t('seedAudio.video')}</span>
                <select value={selectedSource ? '' : form.video} onChange={(e) => { clearTimelineSource(); change('video', e.target.value); }} className={FIELD}>
                  <option value="">{t('seedAudio.videoNone')}</option>
                  {videos.map((f) => <option key={f.path} value={f.path}>{f.path.split('/').pop() ?? f.path}</option>)}
                </select>
                {!videos.length ? <span className="mt-1 block text-[11px] text-[var(--text-faint)]">{t('seedAudio.noVideos')}</span> : null}
              </label>
              {videoUrlField()}
              {selectedSource ? (
                <div className="mt-2 flex items-center gap-2 rounded-[6px] bg-[var(--bg-field)] px-2 py-1.5 text-[11px] text-[var(--text-muted)]">
                  <Film size={13} className="shrink-0 text-[var(--accent)]" />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text)]">{selectedSource.name}</div>
                    <div className="truncate text-[var(--text-faint)]">{selectedSource.track != null ? `V${selectedSource.track + 1} · ` : ''}{(selectedSource.durationMs / 1000).toFixed(1)}s · {(selectedSource.startMs / 1000).toFixed(2)}s{selectedSource.sourceInMs != null && selectedSource.sourceOutMs != null ? ` · src ${(selectedSource.sourceInMs / 1000).toFixed(2)}–${(selectedSource.sourceOutMs / 1000).toFixed(2)}s · ${(selectedSource.speed ?? 1).toFixed(2)}×` : ''}</div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {mode === 'dub' ? (
            <div className="mt-3">
              <span className={LABEL}>{t('seedAudio.refAudio')}</span>
              <span className="mb-1.5 block text-[11px] text-[var(--text-faint)]">{t('seedAudio.refAudioHint')}</span>
              {audios.length ? (
                <div className="flex max-h-28 flex-col gap-1 overflow-y-auto rounded-[6px] border border-[var(--border)] p-1.5">
                  {audios.map((f) => {
                    const picked = form.refAudio.includes(f.path);
                    const index = form.refAudio.indexOf(f.path);
                    return (
                      <button key={f.path} type="button" aria-pressed={picked} onClick={() => change('refAudio', picked ? form.refAudio.filter((one) => one !== f.path) : [...form.refAudio, f.path])}
                        className={`flex items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[12px] ${picked ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-field)]'}`}>
                        <span className={`grid h-3.5 w-3.5 place-items-center rounded-[6px] border ${picked ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-strong)]'}`}>{picked ? <Check size={11} /> : null}</span>
                        <span className="w-12 shrink-0 font-mono text-[11px] text-[var(--accent)]">{picked ? refAudioLabel(index) : ''}</span>
                        <span className="min-w-0 flex-1 truncate">{f.path.split('/').pop() ?? f.path}</span>
                      </button>
                    );
                  })}
                </div>
              ) : <p className="rounded-[6px] bg-[var(--bg-field)] px-2 py-1.5 text-[11px] text-[var(--text-faint)]">{t('seedAudio.noAudios')}</p>}
            </div>
          ) : null}

          {mode === 'translate' ? (
            <div className="mt-3 flex flex-col gap-3">
              <label className="block">
                <span className={LABEL}>{t('seedAudio.targetLanguage')}</span>
                <select value={form.targetLanguage} onChange={(e) => change('targetLanguage', e.target.value)} className={FIELD}>
                  {SEED_AUDIO_LANGUAGES.map((lang) => <option key={lang.code} value={lang.code}>{lang.label} · {lang.code}</option>)}
                </select>
              </label>
              <label className="flex items-start gap-2 text-[12px] text-[var(--text-muted)]">
                <input type="checkbox" checked={form.subtitles} onChange={(e) => change('subtitles', e.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
                <span>{t('seedAudio.subtitles')}<span className="mt-0.5 block text-[11px] text-[var(--text-faint)]">{t('seedAudio.subtitlesHint')}</span></span>
              </label>
            </div>
          ) : null}

          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="block">
              <span className={LABEL}>{t('seedAudio.format')}</span>
              <select value={form.format} onChange={(e) => change('format', e.target.value)} className={FIELD}>
                {SEED_AUDIO_FORMATS.map((one) => <option key={one} value={one}>{one}</option>)}
              </select>
            </label>
            <label className="block">
              <span className={LABEL}>{t('seedAudio.sampleRate')}</span>
              <input type="number" min={1} value={form.sampleRate} onChange={(e) => change('sampleRate', e.target.value)} placeholder="24000" className={FIELD} />
            </label>
            {mode !== 'translate' ? (
              <>
                <label className="block"><span className={LABEL}>{t('seedAudio.speechRate')}</span><input type="number" step="0.05" value={form.speechRate} onChange={(e) => change('speechRate', e.target.value)} placeholder="1" className={FIELD} /></label>
                <label className="block"><span className={LABEL}>{t('seedAudio.loudnessRate')}</span><input type="number" step="0.05" value={form.loudnessRate} onChange={(e) => change('loudnessRate', e.target.value)} placeholder="1" className={FIELD} /></label>
                <label className="block col-span-2"><span className={LABEL}>{t('seedAudio.pitchRate')}</span><input type="number" step="0.05" value={form.pitchRate} onChange={(e) => change('pitchRate', e.target.value)} placeholder="1" className={FIELD} /></label>
              </>
            ) : null}
          </div>
          <label className="mt-2 flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
            <input type="checkbox" checked={form.watermark} onChange={(e) => change('watermark', e.target.checked)} className="accent-[var(--accent)]" />
            {t('seedAudio.watermark')}
          </label>

          {automaticInsert ? (
            <label className="mt-3 flex items-start gap-2 rounded-[8px] border border-[var(--border)] px-2.5 py-2 text-[12px] text-[var(--text-muted)]">
              <input type="checkbox" checked={autoBackfill} onChange={(e) => setAutoBackfill(e.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
              <span>{t('seedAudio.autoBackfill')}<span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-faint)]">{t('seedAudio.autoBackfillHint')}</span></span>
            </label>
          ) : null}

          <div className="mt-3 flex items-center gap-2">
            <button type="button" disabled={!valid} onClick={() => void generate()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 text-[12px] font-semibold text-[var(--bg-panel)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
              {running ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : <Sparkles size={14} />}
              {running ? t('seedAudio.working') : t('seedAudio.generate')}
            </button>
            {running ? <button type="button" onClick={() => abort.current?.abort()} className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('seedAudio.cancel')}</button> : null}
          </div>
          {error ? <p role="alert" className="mt-2 rounded-[6px] border border-[var(--err)]/40 px-2 py-1.5 text-[12px] text-[var(--err)]">{error}</p> : null}
        </section>

        <aside className={stacked
          ? 'shrink-0 border-t border-[var(--border)] bg-[var(--bg-panel)] px-3 pb-4 pt-3'
          : 'min-h-0 overflow-y-auto border-t border-[var(--border)] bg-[var(--bg-panel)] px-3 pb-4 pt-3 @[720px]:border-l @[720px]:border-t-0'}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-semibold text-[var(--text)]">{t('seedAudio.result')}</h3>
            {history.length ? <span className="text-[11px] text-[var(--text-faint)]">{t('seedAudio.history')} · {history.length}</span> : null}
          </div>
          {history.length > 1 ? (
            <div className="mt-2 flex gap-1 overflow-x-auto pb-1">
              {history.map((item) => (
                <button key={item.id} type="button" onClick={() => setResult(item)}
                  className={`shrink-0 rounded-[6px] border px-2 py-1 text-[11px] ${result?.id === item.id ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                  {t(`seedAudio.mode.${item.mode}`)} · {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </button>
              ))}
            </div>
          ) : null}

          {!result ? (
            <div className="mt-8 flex flex-col items-center justify-center rounded-[8px] border border-dashed border-[var(--border)] px-4 py-8 text-center">
              <Sparkles size={20} className="text-[var(--text-faint)]" />
              <p className="mt-2 text-[12px] leading-snug text-[var(--text-faint)]">{t('seedAudio.resultEmpty')}</p>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]"><Clock3 size={11} />{new Date(result.createdAt).toLocaleString()}</div>
              {result.audios.length ? result.audios.map((one) => (
                <div key={one.path} className="rounded-[8px] bg-[var(--bg-field)] p-2">
                  <audio controls preload="none" src={fileUrl(one.path)} className="h-8 w-full" />
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[11px] text-[var(--text-faint)]">{one.path.split('/').pop()}</span>
                    {present[one.path] === false ? (
                      <button type="button" disabled title={t('ai.addTimeline.gone')} data-ai-add-timeline=""
                        className="shrink-0 rounded-[6px] border border-[var(--border-strong)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] disabled:cursor-default disabled:opacity-60">
                        {t('ai.addTimeline.button')}
                      </button>
                    ) : (
                      <button type="button" disabled={result.backfilledPaths.includes(one.path) || inserting.has(one.path)} onClick={() => void manualInsert(one)}
                        title={t('ai.addTimeline.button')} data-ai-add-timeline=""
                        className="shrink-0 rounded-[6px] border border-[var(--border-strong)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)] disabled:cursor-default disabled:opacity-60">
                        {result.backfilledPaths.includes(one.path) ? t('seedAudio.backfilled') : t('seedAudio.insert')}
                      </button>
                    )}
                  </div>
                  {result.source ? <p className="mt-1 truncate text-[10px] text-[var(--text-faint)]">{t('seedAudio.sourceClip')}: {result.source.name}</p> : null}
                </div>
              )) : <p className="text-[12px] text-[var(--text-faint)]">{t('seedAudio.noAudio')}</p>}
              {result.video ? <p className="truncate text-[11px] text-[var(--text-faint)]">{t('seedAudio.videoMade')}: {result.video}</p> : null}
              {result.mode === 'translate' && (result.translated.length || result.original.length) ? (
                <div className="rounded-[8px] border border-[var(--border)] p-2">
                  <div className="mb-1.5 text-[12px] font-medium text-[var(--text-faint)]">{t('seedAudio.subtitlePreview')}</div>
                  {[...result.translated, ...result.original].map((one, i) => (
                    <div key={`${one.path}-${i}`} className="mb-2 last:mb-0">
                      <div className="mb-0.5 text-[11px] text-[var(--accent)]">{i < result.translated.length ? t('seedAudio.translated') : t('seedAudio.original')} · {one.path.split('/').pop()}</div>
                      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-[6px] bg-[var(--bg-field)] p-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">{subtitles[one.path] || t('seedAudio.noSubtitleText')}</pre>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
