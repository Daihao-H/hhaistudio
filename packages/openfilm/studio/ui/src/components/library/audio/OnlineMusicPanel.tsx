/**
 * A piece of music made with an online service the person is signed in to (Mozart AI, or another provider that offers
 * music), from the assets drawer. Not this computer's own models (that is AiGeneratePanel): the service makes the song
 * and spends its own credits.
 *
 * What it makes lands in the project (`assets/audio/music/<name>.mp3`) — the receipt says where — and is offered for the
 * film right here. A song takes a couple of minutes, so the button says it is still working and keeps the time; there is
 * no short timeout.
 */
import React from 'react';
import { Check, Music, Sparkles, Square } from 'lucide-react';
import { api, receiptOf } from '@/api';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { audioFormatOf, type AudioFileFacts } from '@/lib/audio-files';
import { useProviders } from '@/lib/providers';
import { refreshSaved } from '@/lib/saved';
import { AudioDropZone } from './AudioDropZone';
import { useMediaPresence } from '../../ai/media-presence';
import { PromptOptimizeButton } from '../../PromptOptimizeButton';

const FIELD = 'w-full rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'block text-[12px] font-medium text-[var(--text-faint)]';

/** 「翻新已有音频」带来的东西：一段项目里的音频，和预设风格在后台填好的提示词（面板里不显示）。 */
export interface OnlineMusicRefresh {
  /** the project's own audio, as the clip's menu named it */
  source: { path: string; name: string };
  /** the words the preset style asks with: sent with the request, never put in the panel */
  prompt: string;
}

/** A file name from the words: letters and digits, spaces as dashes; `openfilm get --out` takes nothing else. */
const slugOf = (words: string) => {
  const slug = words.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || 'online-music';
};

export function OnlineMusicPanel({ folder, projectId, onAdd, onGenerated, initial }: {
  /** the project's own folder: what is made lands in it */
  folder?: string;
  /** the project it is made in: a file of this computer is brought into it, so the service can be sent it */
  projectId?: string | null;
  /** put it on the film at the playhead */
  onAdd?: (path: string, durationMs?: number) => void;
  /** the file made, as the project names it */
  onGenerated?: (path: string) => void;
  /** 「翻新已有音频」：打开在「翻新」上，源音频与后台提示词预先就位（提示词不显示在面板里） */
  initial?: OnlineMusicRefresh;
}) {
  const t = useT();
  const hook = useProviders();
  const state = hook.state;
  const root = (folder ?? '').trim();

  /* the services that make music now, connected ones only; Local services is this computer, not an online model */
  const online = React.useMemo(
    () => (state?.providers ?? []).filter((p) => p.id !== 'local' && Boolean(p.source) && p.verbs.includes('music')),
    [state],
  );
  const [providerId, setProviderId] = React.useState('');
  const [modelId, setModelId] = React.useState('');
  const models = React.useMemo(() => online.find((p) => p.id === providerId)?.models.music ?? [], [online, providerId]);

  /* the one the person chose for music in Settings, else the first that is connected; kept valid as the list changes */
  React.useEffect(() => {
    if (providerId && online.some((p) => p.id === providerId)) return;
    const preferred = state?.use.music;
    setProviderId(online.some((p) => p.id === preferred) ? String(preferred) : online[0]?.id ?? '');
  }, [online, providerId, state?.use.music]);
  /* the provider's first model until another is picked; never one it no longer offers */
  React.useEffect(() => {
    if (!models.length) { if (modelId) setModelId(''); return; }
    if (modelId && models.some((m) => m.id === modelId)) return;
    setModelId(models[0]!.id);
  }, [models, modelId]);

  const [prompt, setPrompt] = React.useState('');
  const [lyrics, setLyrics] = React.useState('');
  const [instrumental, setInstrumental] = React.useState(false);
  const [title, setTitle] = React.useState('');
  /* 预设风格带来的提示词：随请求发出，却不在面板上出现（输入框仍为空） */
  const [hidden, setHidden] = React.useState('');
  /* a new song from words, or a piece of audio remade in another style (a cover, which keeps the melody) */
  const [mode, setMode] = React.useState<'song' | 'cover'>('song');
  const [files, setFiles] = React.useState<AudioFileFacts[]>([]);
  const [running, setRunning] = React.useState(false);
  const [startedAt, setStartedAt] = React.useState<number | null>(null);
  const [now, setNow] = React.useState(() => Date.now());
  const [error, setError] = React.useState<{ why: string; balance: boolean } | null>(null);
  const [made, setMade] = React.useState<{ takes: Array<{ path: string; seconds: number | null }> } | null>(null);
  /* 请求还没回来之前 running 才置真：连点两下会开出两次、花两份额度 */
  const submitting = React.useRef(false);
  const abort = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (startedAt === null) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 1000));

  React.useEffect(() => () => abort.current?.abort(), []);

  /* 「翻新已有音频」打开时：源音频放进翻新表单，预设风格的提示词只留在后台 */
  const appliedInitial = React.useRef<OnlineMusicRefresh | null>(null);
  React.useEffect(() => {
    if (!initial || appliedInitial.current === initial) return;
    appliedInitial.current = initial;
    setMode('cover');
    setInstrumental(true);
    setFiles([{
      name: initial.source.name,
      size: 0,
      format: audioFormatOf(initial.source.name) ?? 'wav',
      duration: null,
      sampleRate: null,
      channels: null,
      peaks: [],
      readable: false,
      path: initial.source.path,
    }]);
    setHidden(initial.prompt);
    setPrompt('');
    setLyrics('');
    setError(null);
    setMade(null);
  }, [initial]);

  const provider = online.find((p) => p.id === providerId);
  /* whether each take made is still on disk: one that was deleted is not offered */
  const present = useMediaPresence(projectId, made ? made.takes.map((one) => one.path) : []);
  const busy = running || submitting.current;
  const cover = mode === 'cover';
  /* what the request asks with: the words typed in the panel, else the style's own (which the panel never shows) */
  const words = prompt.trim() || hidden;
  const ready = Boolean(root) && Boolean(words) && Boolean(providerId) && !busy && Boolean(state)
    && (!cover || files.length > 0);

  /** The audio being remade, as the project names it (a file of this computer is brought in first). */
  const sourcePathOf = async (): Promise<string> => {
    const file = files[0];
    if (!file) throw new Error(t('audioWork.online.coverNeed'));
    if (file.path) return file.path;
    const at = file.file ? studioHost?.folders?.pathOf(file.file) ?? '' : '';
    if (!at || !projectId) throw new Error(t('audioWork.needPath'));
    const landed = await api.bring(projectId, [at], 'assets');
    if (!landed[0]) throw new Error(t('audioWork.needPath'));
    return landed[0];
  };

  const generate = async () => {
    const typed = prompt.trim();
    const asked = typed || hidden;
    if (!asked || !root || !providerId || busy) return;
    submitting.current = true;
    setError(null);
    setMade(null);
    setRunning(true);
    setNow(Date.now());
    setStartedAt(Date.now());
    const controller = new AbortController();
    abort.current = controller;
    try {
      const args: Record<string, unknown> = { prompt: asked, out: slugOf(title.trim() || asked) };
      if (cover) {
        args.mode = 'style';
        args.source = await sourcePathOf();
      }
      if (instrumental) args.instrumental = true;
      else if (lyrics.trim()) args.lyrics = lyrics.trim();
      if (title.trim()) args.title = title.trim();
      /* a cover's model is the service's cover model, chosen there; a song's is the one picked above */
      const pick = cover ? { via: providerId } : { via: providerId, ...(modelId ? { model: modelId } : {}) };
      const text = await api.make(root, 'music', args, pick, controller.signal);
      const receipt = receiptOf(text);
      /* the service makes two takes (Mozart AI's own default): both are offered, the first named by the receipt */
      const listed = Array.isArray(receipt.takes)
        ? (receipt.takes as Array<{ src?: unknown; dur?: unknown }>).flatMap((take) => {
          const path = typeof take?.src === 'string' ? take.src : '';
          const seconds = typeof take?.dur === 'number' && Number.isFinite(take.dur) ? take.dur : null;
          return path ? [{ path, seconds }] : [];
        })
        : [];
      const first = typeof receipt.src === 'string' ? receipt.src : '';
      const seconds = typeof receipt.dur === 'number' && Number.isFinite(receipt.dur) ? receipt.dur : null;
      const takes = listed.length ? listed : first ? [{ path: first, seconds }] : [];
      setMade({ takes });
      if (takes[0]) { refreshSaved(); onGenerated?.(takes[0].path); }
    } catch (e) {
      const why = e instanceof Error && e.message ? e.message : String(e);
      setError({ why, balance: (e as { reason?: string } | null)?.reason === 'balance' });
    } finally {
      submitting.current = false;
      abort.current = null;
      setRunning(false);
      setStartedAt(null);
    }
  };

  const cancel = () => {
    abort.current?.abort();
  };

  const addTake = (take: { path: string; seconds: number | null }) => {
    if (!take.path || !onAdd) return;
    onAdd(take.path, take.seconds !== null ? Math.round(take.seconds * 1000) : undefined);
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-y-auto px-3 pb-[calc(var(--drawer-under,0px)+14px)] pt-3">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[var(--bg-field)] text-[var(--text)]">
          <Music size={15} strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-[var(--text)]">{t('audioWork.source.online')}</div>
          <div className="truncate text-[11px] text-[var(--text-faint)]">{t('audioWork.online.promptHint')}</div>
        </div>
      </div>

      {!state ? (
        <p className="mt-3 text-[12px] text-[var(--text-faint)]">…</p>
      ) : online.length === 0 ? (
        <p className="mt-3 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
          {t('audioWork.online.noProvider')}
        </p>
      ) : (
        <>
          <div className="mt-3 flex items-center gap-0.5 rounded-[8px] bg-[var(--bg-field)] p-0.5" role="tablist">
            {(['song', 'cover'] as const).map((one) => (
              <button key={one} type="button" role="tab" aria-selected={mode === one}
                onClick={() => { setMode(one); setError(null); setMade(null); if (one === 'cover') setInstrumental(true); else setHidden(''); }}
                className={`h-6 flex-1 rounded-[6px] px-2.5 text-[12px] font-medium transition ${mode === one ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {t(`audioWork.online.${one}`)}
              </button>
            ))}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 @[300px]:grid-cols-2">
            <div className="min-w-0">
              <label className={LABEL} htmlFor="online-music-provider">{t('audioWork.online.provider')}</label>
              <select id="online-music-provider" value={providerId} onChange={(e) => { setProviderId(e.target.value); setModelId(''); }}
                className={`${FIELD} mt-1`}>
                {online.map((p) => (
                  <option key={p.id} value={p.id}>{p.account ? `${p.name} · ${p.account}` : p.name}</option>
                ))}
              </select>
            </div>
            {cover ? (
              <div className="min-w-0">
                <div className={LABEL}>{t('audioWork.online.model')}</div>
                <div className={`${FIELD} mt-1 truncate opacity-70`}>Hans 2.0 Cover</div>
              </div>
            ) : (
              <div className="min-w-0">
                <label className={LABEL} htmlFor="online-music-model">{t('audioWork.online.model')}</label>
                <select id="online-music-model" value={modelId} onChange={(e) => setModelId(e.target.value)}
                  disabled={!models.length} className={`${FIELD} mt-1 disabled:opacity-60`}>
                  {models.length ? models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)
                    : <option value="">{provider?.name ?? ''}</option>}
                </select>
              </div>
            )}
          </div>

          {cover ? (
            <div className="mt-3">
              <div className={LABEL}>{t('audioWork.online.coverSource')}</div>
              <div className="mt-1">
                <AudioDropZone purpose="reference" purposes={['reference']} value={files} onChange={setFiles} />
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.online.coverHint')}</p>
            </div>
          ) : null}

          <div className="mt-3 flex items-center justify-between gap-2">
            <label className={LABEL} htmlFor="online-music-prompt">{cover ? t('audioWork.online.coverStyle') : t('audioWork.online.prompt')}</label>
            <PromptOptimizeButton text={prompt} media="music" projectId={projectId} onApply={setPrompt} />
          </div>
          <textarea id="online-music-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('audioWork.online.promptHint')} className={`${FIELD} mt-1 min-h-[84px] resize-none leading-relaxed`} />

          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-muted)]">
            <input type="checkbox" checked={instrumental} onChange={(e) => setInstrumental(e.target.checked)}
              className="size-3.5 accent-[var(--accent)]" />
            {t('audioWork.online.instrumental')}
          </label>

          {instrumental ? null : (
            <>
              <label className={`${LABEL} mt-3`} htmlFor="online-music-lyrics">{t('audioWork.online.lyrics')}</label>
              <textarea id="online-music-lyrics" rows={3} value={lyrics} onChange={(e) => setLyrics(e.target.value)}
                placeholder={t('audioWork.online.lyrics')} className={`${FIELD} mt-1 min-h-[72px] resize-none leading-relaxed`} />
            </>
          )}

          <label className={`${LABEL} mt-3`} htmlFor="online-music-title">{t('audioWork.online.title')}</label>
          <input id="online-music-title" value={title} onChange={(e) => setTitle(e.target.value)}
            placeholder={t('audioWork.online.title')} className={`${FIELD} mt-1`} />

          {root ? null : <p className="mt-2 text-[12px] leading-relaxed text-[var(--err)]">{t('aiAudio.noFolder')}</p>}
          {error ? (
            <div className="mt-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed">
              <div className="text-[var(--err)]">{error.balance ? t('asks.balanceTitle').replace('{provider}', provider?.name ?? '') : t('aiAudio.error')}</div>
              <div className="mt-0.5 whitespace-pre-wrap text-[var(--text-muted)]">{error.balance ? t('asks.balanceBody').replace('{provider}', provider?.name ?? '') : error.why}</div>
              {error.balance && providerId ? (
                <button type="button" onClick={() => void api.openBilling(providerId)}
                  className="mt-1.5 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]">
                  {t('asks.manage')}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {busy ? (
              <button type="button" onClick={cancel}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                <Square size={11} fill="currentColor" />{t('audioWork.result.cancel')}
              </button>
            ) : (
              <button type="button" onClick={() => void generate()} disabled={!ready}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--generate-border)] bg-[var(--generate-bg)] px-3 text-[12px] font-medium text-[var(--generate-fg)] transition hover:opacity-90 disabled:cursor-default disabled:opacity-40">
                <Sparkles size={13} />{t('audioWork.online.generate')}
              </button>
            )}
            {busy ? (
              <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{t('audioWork.online.running')} {elapsed} s</span>
            ) : null}
          </div>

          {made ? (
            <div className="mt-2.5 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed">
              <div className="flex items-center gap-1.5 font-medium text-[var(--ok)]"><Check size={12} />{t('audioWork.online.done')}</div>
              {/* 一次请求的两首都在这里，各自可以放到片子上 */}
              {made.takes.map((take) => (
                <div key={take.path} className="mt-1.5 border-t border-[var(--border)] pt-1.5 first:mt-1 first:border-0 first:pt-0">
                  <div className="break-all font-mono text-[11px] text-[var(--text-muted)]">{take.path}</div>
                  {take.seconds !== null ? <div className="tabular-nums text-[var(--text-faint)]">{Math.round(take.seconds)} s</div> : null}
                  {onAdd ? (
                    <button type="button" onClick={() => addTake(take)}
                      disabled={present[take.path] === false}
                      title={present[take.path] === false ? t('ai.addTimeline.gone') : t('audioWork.sfxLib.addToTimeline')}
                      data-ai-add-timeline=""
                      className="mt-1 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
                      {t('audioWork.sfxLib.addToTimeline')}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
