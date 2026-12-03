/**
 * Doubao Seed Audio 1.5 (Volcano Ark) — its own panel in the assets drawer, NEW beside its name.
 *
 * Three modes keep their own forms: text, dubbing with reference video/audio, and video translation. Ark answers one
 * synchronous request with the finished files; there is no task to poll and no percentage to draw. What is made lands
 * in the project, is played here and can be put on the film at the playhead through the drawer's `addFile`.
 */
import React from 'react';
import { Check, LoaderCircle, Sparkles } from 'lucide-react';
import { api, receiptOf, type MediaFile } from '@/api';
import { Toast, useToast } from '../../Toast';
import { useT } from '@/i18n';
import { useProviders } from '@/lib/providers';
import {
  emptySeedAudioForm, receiptPaths, refAudioLabel, seedAudioArgs, SEED_AUDIO_FORMATS, SEED_AUDIO_LANGUAGES, SEED_AUDIO_MODES,
  type SeedAudioForm, type SeedAudioMode,
} from '@/lib/seed-audio';

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'mb-1 block text-[11.5px] font-medium text-[var(--text-faint)]';

type Result = {
  audios: { path: string; dur?: number }[];
  translated: { path: string }[];
  original: { path: string }[];
  video?: string;
  mode: SeedAudioMode;
};

/** What a run made, told to the page that opened the drawer (a continuation can follow it up). */
export type SeedAudioMade = { path: string; mode: SeedAudioMode };

export function SeedAudioPanel({ folder, projectId, onAdd, onMade, onOpenSettings, stacked = false }: {
  /** the project's own folder on this computer: what is made lands in it */
  folder?: string | null;
  projectId?: string | null;
  /** put an audio file on the film at the playhead */
  onAdd?: (path: string, durationMs?: number) => void;
  onMade?: (made: SeedAudioMade) => void;
  /** open the doubao-ark card in Settings → Services */
  onOpenSettings?: (card?: string) => void;
  /** docked at the bottom of a low, wide drawer */
  stacked?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const hook = useProviders();
  const provider = hook.state?.providers.find((p) => p.id === 'doubao-ark');
  const connected = Boolean(provider?.source);
  const root = (folder ?? '').trim();

  const [mode, setMode] = React.useState<SeedAudioMode>('text');
  /* one form per tab: switching modes keeps every dial and every word already typed */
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
  /** An optional advanced fallback: a public address is sent as-is, instead of uploading the project's video. */
  const videoUrlField = () => (
    <label className="block">
      <span className={LABEL}>{t('seedAudio.videoUrl')}</span>
      <input type="url" value={form.videoUrl} onChange={(e) => change('videoUrl', e.target.value)}
        placeholder="https://.../clip.mp4" className={FIELD} />
      <span className="mt-1 block text-[11px] leading-snug text-[var(--text-faint)]">{t('seedAudio.videoUrlHint')}</span>
    </label>
  );

  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<Result | null>(null);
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

  const valid = mode === 'translate'
    ? Boolean((form.video || form.videoUrl.trim()) && form.targetLanguage && root && connected && !running)
    : Boolean(form.text.trim() && root && connected && !running);

  const generate = async () => {
    if (!valid) return;
    setRunning(true);
    setError(null);
    setResult(null);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const out = `seed-audio-${Date.now()}`;
      const args = seedAudioArgs(mode, form, out);
      const text = await api.make(root, 'seed-audio', args, { via: 'doubao-ark' }, controller.signal);
      const receipt = receiptOf(text);
      const made: Result = {
        audios: receiptPaths(receipt.audios),
        translated: receiptPaths(receipt.subtitles).map((one) => ({ path: one.path })),
        original: receiptPaths(receipt.subtitles_source).map((one) => ({ path: one.path })),
        video: typeof receipt.video === 'string' ? receipt.video : undefined,
        mode,
      };
      setResult(made);
      toast.show(t('seedAudio.done'));
      if (made.audios[0]) onMade?.({ path: made.audios[0].path, mode });
    } catch (e) {
      const why = e instanceof Error && e.message ? e.message : String(e);
      setError(controller.signal.aborted ? t('seedAudio.cancelled') : why);
      if (!controller.signal.aborted) toast.showError(t('seedAudio.failed'));
    } finally {
      abort.current = null;
      setRunning(false);
    }
  };

  const insert = (path: string, dur?: number) => {
    onAdd?.(path, dur && dur > 0 ? Math.round(dur * 1000) : undefined);
    toast.show(t('seedAudio.inserted'));
  };

  return (
    <div className={`flex h-full min-h-0 min-w-0 flex-col overflow-y-auto px-3 pb-[calc(var(--drawer-under,0px)+14px)] pt-3 ${stacked ? 'max-w-none' : 'max-w-[720px]'}`}>
      <Toast toast={toast.current} />
      <div className="flex items-start gap-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--bg-field)] text-[var(--accent)]"><Sparkles size={16} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-[var(--text)]">{t('seedAudio.title')}</span>
            <span className="rounded bg-[var(--accent)]/15 px-1.5 py-px text-[9px] font-bold tracking-wide text-[var(--accent)]">NEW</span>
          </div>
          <div className="text-[11px] leading-snug text-[var(--text-faint)]">{t('seedAudio.subtitle')}</div>
        </div>
      </div>

      {!connected ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--bg-field)] px-2.5 py-2 text-[11.5px] text-[var(--text-muted)]">
          <span className="min-w-0 flex-1">{t('seedAudio.connectHint').replace('{env}', provider?.env ?? 'ARK_API_KEY')}</span>
          <button type="button" onClick={() => onOpenSettings?.('doubao-ark')} className="rounded-md border border-[var(--border-strong)] px-2 py-1 font-medium text-[var(--accent)] hover:border-[var(--accent)]">{t('seedAudio.connect')}</button>
        </div>
      ) : null}
      {!root ? <p className="mt-2 text-[11.5px] text-[var(--err)]">{t('seedAudio.needProject')}</p> : null}

      <div className="mt-3 flex gap-0.5 rounded-lg bg-[var(--bg-field)] p-0.5" role="tablist" aria-label={t('seedAudio.title')}>
        {SEED_AUDIO_MODES.map((one) => (
          <button key={one} type="button" role="tab" aria-selected={mode === one} onClick={() => { setMode(one); setError(null); }}
            className={`h-7 flex-1 rounded-md px-2 text-[12px] font-medium transition ${mode === one ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            {t(`seedAudio.mode.${one}`)}
          </button>
        ))}
      </div>

      {mode !== 'translate' ? (
        <label className="mt-3 block">
          <span className={LABEL}>{t(mode === 'dub' ? 'seedAudio.script' : 'seedAudio.text')}</span>
          <textarea rows={stacked ? 4 : 6} value={form.text} onChange={(e) => change('text', e.target.value)}
            placeholder={t(mode === 'dub' ? 'seedAudio.scriptPlaceholder' : 'seedAudio.textPlaceholder')}
            className={`${FIELD} resize-y leading-relaxed`} />
          <span className="mt-1 block text-[11px] leading-snug text-[var(--text-faint)]">{t(mode === 'dub' ? 'seedAudio.scriptHint' : 'seedAudio.syntaxHint')}</span>
        </label>
      ) : null}

      {mode === 'dub' ? (
        <div className="mt-3 flex flex-col gap-3">
          <label className="block">
            <span className={LABEL}>{t('seedAudio.video')}</span>
            <select value={form.video} onChange={(e) => change('video', e.target.value)} className={FIELD}>
              <option value="">{t('seedAudio.videoNone')}</option>
              {videos.map((f) => <option key={f.path} value={f.path}>{f.path.split('/').pop() ?? f.path}</option>)}
            </select>
          </label>
          {videoUrlField()}
          <div>
            <span className={LABEL}>{t('seedAudio.refAudio')}</span>
            <span className="mb-1.5 block text-[11px] text-[var(--text-faint)]">{t('seedAudio.refAudioHint')}</span>
            {audios.length ? (
              <div className="flex max-h-28 flex-col gap-1 overflow-y-auto rounded-md border border-[var(--border)] p-1.5">
                {audios.map((f) => {
                  const picked = form.refAudio.includes(f.path);
                  const index = form.refAudio.indexOf(f.path);
                  return (
                    <button key={f.path} type="button" aria-pressed={picked} onClick={() => change('refAudio', picked ? form.refAudio.filter((one) => one !== f.path) : [...form.refAudio, f.path])}
                      className={`flex items-center gap-2 rounded px-1.5 py-1 text-left text-[11.5px] ${picked ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-field)]'}`}>
                      <span className={`grid h-3.5 w-3.5 place-items-center rounded border ${picked ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-strong)]'}`}>{picked ? <Check size={11} /> : null}</span>
                      <span className="w-12 shrink-0 font-mono text-[10.5px] text-[var(--accent)]">{picked ? refAudioLabel(index) : ''}</span>
                      <span className="min-w-0 flex-1 truncate">{f.path.split('/').pop() ?? f.path}</span>
                    </button>
                  );
                })}
              </div>
            ) : <p className="rounded-md bg-[var(--bg-field)] px-2 py-1.5 text-[11px] text-[var(--text-faint)]">{t('seedAudio.noAudios')}</p>}
          </div>
        </div>
      ) : null}

      {mode === 'translate' ? (
        <div className="mt-3 flex flex-col gap-3">
          <label className="block">
            <span className={LABEL}>{t('seedAudio.video')}</span>
            <select value={form.video} onChange={(e) => change('video', e.target.value)} className={FIELD}>
              <option value="">{t('seedAudio.videoNone')}</option>
              {videos.map((f) => <option key={f.path} value={f.path}>{f.path.split('/').pop() ?? f.path}</option>)}
            </select>
            {!videos.length ? <span className="mt-1 block text-[11px] text-[var(--text-faint)]">{t('seedAudio.noVideos')}</span> : null}
          </label>
          {videoUrlField()}
          <label className="block">
            <span className={LABEL}>{t('seedAudio.targetLanguage')}</span>
            <select value={form.targetLanguage} onChange={(e) => change('targetLanguage', e.target.value)} className={FIELD}>
              {SEED_AUDIO_LANGUAGES.map((lang) => <option key={lang.code} value={lang.code}>{lang.label} · {lang.code}</option>)}
            </select>
          </label>
          <label className="flex items-start gap-2 text-[11.5px] text-[var(--text-muted)]">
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
      <label className="mt-2 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
        <input type="checkbox" checked={form.watermark} onChange={(e) => change('watermark', e.target.checked)} className="accent-[var(--accent)]" />
        {t('seedAudio.watermark')}
      </label>

      <div className="mt-3 flex items-center gap-2">
        <button type="button" disabled={!valid} onClick={() => void generate()}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[12px] font-semibold text-[var(--bg-panel)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
          {running ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : <Sparkles size={14} />}
          {running ? t('seedAudio.working') : t('seedAudio.generate')}
        </button>
        {running ? (
          <button type="button" onClick={() => abort.current?.abort()} className="text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('seedAudio.cancel')}</button>
        ) : null}
      </div>
      {error ? <p role="alert" className="mt-2 rounded-md border border-[var(--err)]/40 px-2 py-1.5 text-[11.5px] text-[var(--err)]">{error}</p> : null}

      {result ? (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <div className="mb-2 text-[12px] font-semibold text-[var(--text)]">{t('seedAudio.result')}</div>
          {result.audios.length ? result.audios.map((one) => (
            <div key={one.path} className="mb-2 rounded-lg bg-[var(--bg-field)] p-2">
              <audio controls preload="none" src={fileUrl(one.path)} className="h-8 w-full" />
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[10.5px] text-[var(--text-faint)]">{one.path.split('/').pop()}</span>
                <button type="button" onClick={() => insert(one.path, one.dur)} className="shrink-0 rounded-md border border-[var(--border-strong)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]">{t('seedAudio.insert')}</button>
              </div>
            </div>
          )) : <p className="text-[11.5px] text-[var(--text-faint)]">{t('seedAudio.noAudio')}</p>}
          {result.video ? <p className="mb-2 truncate text-[10.5px] text-[var(--text-faint)]">{t('seedAudio.videoMade')}: {result.video}</p> : null}
          {mode === 'translate' && (result.translated.length || result.original.length) ? (
            <div className="rounded-lg border border-[var(--border)] p-2">
              <div className="mb-1.5 text-[11.5px] font-medium text-[var(--text-faint)]">{t('seedAudio.subtitlePreview')}</div>
              {[...result.translated, ...result.original].map((one, i) => (
                <div key={`${one.path}-${i}`} className="mb-2 last:mb-0">
                  <div className="mb-0.5 text-[10.5px] text-[var(--accent)]">{i < result.translated.length ? t('seedAudio.translated') : t('seedAudio.original')} · {one.path.split('/').pop()}</div>
                  <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--bg-field)] p-1.5 text-[10.5px] leading-relaxed text-[var(--text-muted)]">{subtitles[one.path] || t('seedAudio.noSubtitleText')}</pre>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
