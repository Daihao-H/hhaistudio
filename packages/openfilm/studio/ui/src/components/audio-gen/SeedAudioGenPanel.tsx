/**
 * The SeedAudio 1.5 generation panel (SPEC §6–§10): the mode select at the bottom left, the model's parameters in
 * the middle, and the smart parts on the right — with the queue and the service's reachability along the bottom.
 *
 * Opening it hides the toolbar; closing it brings the toolbar back for the clip that is still picked. The
 * backdrop closes it, but only after asking when a generated sound has not been dealt with yet.
 *
 * How the sound is actually made is the transport in `lib/audio-node/seed-audio-api.ts`; this file only shows
 * what the panel knows and hands a finished request to whoever runs it.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, Sparkles, X } from 'lucide-react';
import { AUDIO_GEN_MODES, type AudioGenMode } from '../../lib/audio-node/audio-node-meta.ts';
import { useSeedAudioPanel, type ModeForm } from '../../lib/audio-node/seed-audio-panel-store.ts';
import { buildRequest, ttsEstimateSeconds, type BuildProblem, type BuiltRequest } from '../../lib/audio-node/seed-audio-request.ts';
import { AUDIO_GEN_UNHONOURED } from '../../lib/audio-node/audio-gen-provider.ts';
import { sfxNegativeWording } from '../../lib/audio-node/sfx-prompt.ts';
import type { AudioTask } from '../../lib/audio-node/audio-task-queue.ts';
import { useT } from '@/i18n';

export const PANEL_Z = 10100;

const FIELD = 'w-full rounded-md bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const LABEL = 'mb-1 block text-[11.5px] font-medium text-[var(--text-faint)]';
const CHECK = 'flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]';

/** What the panel needs from the page that opened it. */
export interface SeedAudioGenPanelProps {
  /** The models the service offers; the first is the one picked when none was remembered. */
  models: readonly { id: string; name: string; available: boolean; reason?: string }[];
  /** Run a built request; the panel shows what it is doing and what came back. */
  onGenerate(built: BuiltRequest): void;
  /** What the last finished job made, shown in the preview row. */
  preview?: { path: string; duration: number } | null;
  /** Whether a finished sound is still waiting to be dealt with (it asks before closing). */
  unsaved?: boolean;
  /** Stop a job that is waiting or running; the queue list offers it beside each of them. */
  onCancelTask?(id: string): void;
  /** How long the chosen reference sound is, when it is known. */
  referenceSeconds?: number;
}

const STATUS_DOT: Record<'unknown' | 'ok' | 'degraded' | 'down', string> = {
  /* nothing has asked yet: a hollow dot, not a colour that would mean the service is fine */
  unknown: 'border border-[var(--text-faint)] bg-transparent',
  ok: 'bg-[var(--ok)]',
  degraded: 'bg-[var(--warn)]',
  down: 'bg-[var(--err)]',
};

export function SeedAudioGenPanel({
  models, onGenerate, preview, unsaved = false, referenceSeconds, onCancelTask,
}: SeedAudioGenPanelProps) {
  const t = useT();
  const panel = useSeedAudioPanel;
  const open = panel((s) => s.open);
  const mode = panel((s) => s.activeMode);
  const modelId = panel((s) => s.selectedModelId);
  const forms = panel((s) => s.forms);
  const smart = panel((s) => s.smart);
  const insertMode = panel((s) => s.insertMode);
  const sampleRate = panel((s) => s.sampleRate);
  const localInference = panel((s) => s.localInference);
  const channel = panel((s) => s.channel);
  const tasks = panel((s) => s.tasks);
  const apiStatus = panel((s) => s.apiStatus);
  const setMode = panel((s) => s.setMode);
  const setModel = panel((s) => s.setModel);
  const setForm = panel((s) => s.setForm);
  const setSmart = panel((s) => s.setSmart);
  const setInsertMode = panel((s) => s.setInsertMode);
  const setSampleRate = panel((s) => s.setSampleRate);
  const setLocalInference = panel((s) => s.setLocalInference);
  const setChannel = panel((s) => s.setChannel);
  const closePanel = panel((s) => s.closePanel);

  const [confirmClose, setConfirmClose] = React.useState(false);
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [queueOpen, setQueueOpen] = React.useState(false);

  const built = React.useMemo(
    () => buildRequest({ mode, forms, smart, sampleRate, referenceSeconds }),
    [mode, forms, smart, sampleRate, referenceSeconds],
  );
  const problem = 'problem' in built ? (built as BuildProblem).problem : null;
  const running = tasks.filter((one: AudioTask) => one.state === 'running' || one.state === 'pending');
  /* nothing to run with: the button is refused with the reason, rather than starting a job that cannot succeed */
  const usableModels = React.useMemo(() => models.filter((one) => one.available), [models]);
  const noModel = usableModels.length === 0;
  /* the dials of this mode its verb has no argument for — named beside the form, never dropped in silence */
  const unhonoured = AUDIO_GEN_UNHONOURED[mode];
  /* 提示词里的否定写法（B-20）：这条链路没有负面提示词参数，写了「不要音乐」模型常照做，劝一句正向描述 */
  const negations = React.useMemo(() => sfxNegativeWording(forms.generate.prompt), [forms.generate.prompt]);

  const askClose = React.useCallback(() => {
    if (unsaved && !confirmClose) { setConfirmClose(true); return; }
    setConfirmClose(false);
    closePanel();
  }, [unsaved, confirmClose, closePanel]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      askClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, askClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="presentation"
      data-seedaudio-panel=""
      style={{ zIndex: PANEL_Z }}
      className="fixed inset-0 flex items-center justify-center bg-black/50 p-4"
      onPointerDown={(e) => { if (e.target === e.currentTarget) askClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('audioGen.title')}
        className="relative flex h-[560px] min-h-[480px] w-[880px] min-w-[720px] max-w-[96vw] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-topbar-popover)] shadow-[var(--shadow-lg)]"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
          <Sparkles size={16} className="shrink-0 text-[var(--accent)]" />
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--text)]">{t('audioGen.title')}</h2>
          <button type="button" onClick={askClose} aria-label={t('audioGen.close')} className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
            <X size={15} />
          </button>
        </header>

        {confirmClose ? (
          <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--warn)]/10 px-3 py-2 text-[12px] text-[var(--text)]">
            <span className="min-w-0 flex-1">{t('audioGen.unsaved')}</span>
            <button type="button" onClick={() => { setConfirmClose(false); closePanel(); }} className="rounded px-2 py-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
              {t('audioGen.discard')}
            </button>
            <button type="button" onClick={() => setConfirmClose(false)} className="rounded bg-[var(--accent)] px-2 py-1 font-medium text-white">
              {t('audioGen.keep')}
            </button>
          </div>
        ) : null}

        {/* three columns, 28 : 44 : 28 */}
        <div className="grid min-h-0 flex-1 grid-cols-[28%_44%_28%] overflow-hidden">
          <section className="flex min-h-0 flex-col border-r border-[var(--border)]">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              <span className={LABEL}>{t('audioGen.modeLabel')}</span>
              <div role="radiogroup" aria-label={t('audioGen.modeLabel')} className="flex flex-col gap-1">
                {AUDIO_GEN_MODES.map((one: AudioGenMode, at: number) => (
                  <button
                    key={one}
                    type="button"
                    role="radio"
                    aria-checked={mode === one}
                    /* one tab stop into the group, then the arrows walk it: a radiogroup's own keyboard (SPEC §15.17) */
                    tabIndex={mode === one ? 0 : -1}
                    onClick={() => setMode(one)}
                    onKeyDown={(e) => {
                      const last = AUDIO_GEN_MODES.length - 1;
                      const next = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (at + 1) % AUDIO_GEN_MODES.length
                        : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (at <= 0 ? last : at - 1)
                          : e.key === 'Home' ? 0
                            : e.key === 'End' ? last
                              : -1;
                      if (next < 0) return;
                      e.preventDefault();
                      const picked = AUDIO_GEN_MODES[next];
                      if (!picked) return;
                      setMode(picked);
                      e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
                    }}
                    className={`rounded-md px-2 py-1.5 text-left text-[12px] ${mode === one
                      ? 'bg-[var(--accent)]/18 text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-field)]'}`}
                  >
                    {t(`audioGen.mode.${one}`)}
                  </button>
                ))}
              </div>
            </div>
            {/* the mode select sits at the panel's bottom left (SPEC §6) */}
            <div className="shrink-0 border-t border-[var(--border)] px-3 py-2">
              <label className="block">
                <span className={LABEL}>{t('audioGen.modeSelect')}</span>
                <select value={mode} onChange={(e) => setMode(e.target.value as AudioGenMode)} className={FIELD}>
                  {AUDIO_GEN_MODES.map((one) => (
                    <option key={one} value={one}>{t(`audioGen.mode.${one}`)}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="min-h-0 overflow-y-auto px-3 py-3" aria-label={t('audioGen.modelSection')}>
            <label className="block">
              <span className={LABEL}>{t('audioGen.model')}</span>
              {models.length ? (
                <select value={modelId} onChange={(e) => setModel(e.target.value)} className={FIELD}>
                  {models.map((one) => (
                    <option key={one.id} value={one.id} disabled={!one.available}>
                      {one.name}{one.available ? '' : ` · ${one.reason ?? t('audioGen.modelUnavailable')}`}
                    </option>
                  ))}
                </select>
              ) : (
                /* no service offers a model: the field says so instead of showing a picker with nothing in it */
                <span role="status" className={`${FIELD} block text-[var(--text-faint)]`}>{t('audioGen.modelNone')}</span>
              )}
            </label>
            {usableModels.length ? null : (
              <p role="status" className="mt-2 text-[11.5px] text-[var(--warn)]">{t('audioGen.modelConnectHint')}</p>
            )}
            {/*
              What the verb this mode runs on cannot take. Said beside the form, because a dial that is dropped in
              silence reads as though it had worked (SPEC §11: the four modes, the app's own verbs).
            */}
            <p className="mt-2 text-[11px] leading-snug text-[var(--text-faint)]">
              {t(`audioGen.verb.${mode}`)}
              {unhonoured.length ? ` ${t('audioGen.verbDropped').replace('{list}', unhonoured.map((one) => t(`audioGen.dial.${one}`)).join('、'))}` : ''}
            </p>

            {mode === 'generate' ? (
              <>
                <label className="mt-3 block">
                  <span className={LABEL}>{t('audioGen.generate.prompt')}</span>
                  <textarea rows={4} value={forms.generate.prompt} onChange={(e) => setForm('generate', { prompt: e.target.value })} className={`${FIELD} resize-y`} />
                </label>
                {negations.length ? (
                  <p role="status" className="mt-1 text-[11px] leading-snug text-[var(--warn)]">
                    {t('audioGen.generate.negativeWording').replace('{words}', negations.join('、'))}
                  </p>
                ) : null}
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.generate.negative')}</span>
                  <input value={forms.generate.negativePrompt} onChange={(e) => setForm('generate', { negativePrompt: e.target.value })} className={FIELD} />
                </label>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.generate.duration')}</span>
                  <input type="number" min={0.5} max={22} step={0.5} value={forms.generate.duration} onChange={(e) => setForm('generate', { duration: Number(e.target.value) })} className={FIELD} />
                </label>
                <label className={`${CHECK} mt-2`}>
                  <input type="checkbox" checked={forms.generate.loop} onChange={(e) => setForm('generate', { loop: e.target.checked })} className="accent-[var(--accent)]" />
                  <span>{t('audioGen.generate.loop')}</span>
                </label>
              </>
            ) : null}

            {mode === 'tts' ? (
              <>
                <label className="mt-3 block">
                  <span className={LABEL}>{t('audioGen.tts.text')}</span>
                  <textarea rows={5} value={forms.tts.text} onChange={(e) => setForm('tts', { text: e.target.value })} className={`${FIELD} resize-y`} />
                  <span className="mt-1 block text-[11px] text-[var(--text-faint)]">
                    {t('audioGen.tts.count').replace('{n}', String(forms.tts.text.replace(/\s/g, '').length))}
                    {' · '}
                    {t('audioGen.tts.estimate').replace('{s}', ttsEstimateSeconds(forms.tts.text, forms.tts.speed).toFixed(1))}
                  </span>
                </label>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.tts.voice')}</span>
                  <input value={forms.tts.voiceId} onChange={(e) => setForm('tts', { voiceId: e.target.value })} className={FIELD} />
                </label>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.tts.speed')}</span>
                  <input type="number" min={0.5} max={2} step={0.05} value={forms.tts.speed} onChange={(e) => setForm('tts', { speed: Number(e.target.value) })} className={FIELD} />
                </label>
              </>
            ) : null}

            {mode === 'dub' ? (
              <>
                <p className="mt-3 text-[11.5px] text-[var(--text-muted)]">
                  {t('audioGen.dub.segments').replace('{n}', String(forms.dub.segments.length))}
                </p>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.dub.source.label')}</span>
                  <select value={forms.dub.source} onChange={(e) => setForm('dub', { source: e.target.value as 'selection' | 'track' })} className={FIELD}>
                    <option value="selection">{t('audioGen.dub.source.selection')}</option>
                    <option value="track">{t('audioGen.dub.source.track')}</option>
                  </select>
                </label>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.dub.segmentation.label')}</span>
                  <select value={forms.dub.segmentation} onChange={(e) => setForm('dub', { segmentation: e.target.value as 'subtitle' | 'punctuation' | 'manual' })} className={FIELD}>
                    <option value="subtitle">{t('audioGen.dub.segmentation.subtitle')}</option>
                    <option value="punctuation">{t('audioGen.dub.segmentation.punctuation')}</option>
                    <option value="manual">{t('audioGen.dub.segmentation.manual')}</option>
                  </select>
                </label>
                {forms.dub.segments.length ? (
                  <ol className="mt-2 flex max-h-32 flex-col gap-1 overflow-y-auto rounded-md border border-[var(--border)] p-1.5" data-seedaudio-dub-segments="">
                    {forms.dub.segments.map((one, at) => (
                      <li key={`${at}-${one.start}`} className="flex items-baseline gap-2 text-[11px] text-[var(--text-muted)]">
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">{one.start.toFixed(1)}–{one.end.toFixed(1)}s</span>
                        <span className="min-w-0 flex-1 truncate">{one.text}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p role="status" className="mt-2 text-[11px] text-[var(--text-faint)]">{t('audioGen.dub.noCues')}</p>
                )}
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.dub.voice')}</span>
                  <input value={forms.dub.voiceId} onChange={(e) => setForm('dub', { voiceId: e.target.value })} className={FIELD} />
                </label>
                <label className={`${CHECK} mt-2`}>
                  <input type="checkbox" checked={forms.dub.align} onChange={(e) => setForm('dub', { align: e.target.checked })} className="accent-[var(--accent)]" />
                  <span>{t('audioGen.dub.align')}</span>
                </label>
              </>
            ) : null}

            {mode === 'music' ? (
              <>
                <label className="mt-3 block">
                  <span className={LABEL}>{t('audioGen.music.genre')}</span>
                  <input value={forms.music.genre} onChange={(e) => setForm('music', { genre: e.target.value })} className={FIELD} />
                </label>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.music.bpm')}</span>
                  <input type="number" min={40} max={200} value={forms.music.bpm} onChange={(e) => setForm('music', { bpm: Number(e.target.value) })} className={FIELD} />
                </label>
                <label className="mt-2 block">
                  <span className={LABEL}>{t('audioGen.music.duration')}</span>
                  <input type="number" min={5} max={180} value={forms.music.duration} onChange={(e) => setForm('music', { duration: Number(e.target.value) })} className={FIELD} />
                </label>
                <label className={`${CHECK} mt-2`}>
                  <input type="checkbox" checked={forms.music.withDrums} onChange={(e) => setForm('music', { withDrums: e.target.checked })} className="accent-[var(--accent)]" />
                  <span>{t('audioGen.music.drums')}</span>
                </label>
                <label className={`${CHECK} mt-1`}>
                  <input type="checkbox" checked={forms.music.withVocals} onChange={(e) => setForm('music', { withVocals: e.target.checked })} className="accent-[var(--accent)]" />
                  <span>{t('audioGen.music.vocals')}</span>
                </label>
              </>
            ) : null}

            <label className="mt-3 block">
              <span className={LABEL}>{t('audioGen.sampleRate')}</span>
              <select value={sampleRate} onChange={(e) => setSampleRate(Number(e.target.value) as 44100 | 48000)} className={FIELD}>
                <option value={44100}>44100 Hz</option>
                <option value={48000}>48000 Hz</option>
              </select>
            </label>
          </section>

          <section className="min-h-0 overflow-y-auto border-l border-[var(--border)] px-3 py-3" aria-label={t('audioGen.smartSection')}>
            <span className={LABEL}>{t('audioGen.smartLabel')}</span>
            <label className={CHECK}>
              <input type="checkbox" checked={smart.polish} onChange={(e) => setSmart({ polish: e.target.checked })} className="accent-[var(--accent)]" />
              <span>{t('audioGen.smart.polish')}</span>
            </label>
            <label className={`${CHECK} mt-1`}>
              <input type="checkbox" checked={smart.denoise} onChange={(e) => setSmart({ denoise: e.target.checked })} className="accent-[var(--accent)]" />
              <span>{t('audioGen.smart.denoise')}</span>
            </label>

            <label className="mt-3 block">
              <span className={LABEL}>{t('audioGen.reference')}</span>
              <input
                value={smart.referenceAudio ?? ''}
                placeholder={t('audioGen.referenceHint')}
                onChange={(e) => setSmart({ referenceAudio: e.target.value || null })}
                className={FIELD}
              />
            </label>

            <label className="mt-3 block">
              <span className={LABEL}>{t('audioGen.insertLabel')}</span>
              <select value={insertMode} onChange={(e) => setInsertMode(e.target.value as 'playhead' | 'replace' | 'newTrack')} className={FIELD}>
                <option value="playhead">{t('audioGen.insert.playhead')}</option>
                <option value="replace">{t('audioGen.insert.replace')}</option>
                <option value="newTrack">{t('audioGen.insert.newTrack')}</option>
              </select>
            </label>
            <label className={`${CHECK} mt-2`}>
              <input type="checkbox" checked={smart.saveToLibrary} onChange={(e) => setSmart({ saveToLibrary: e.target.checked })} className="accent-[var(--accent)]" />
              <span>{t('audioGen.saveToLibrary')}</span>
            </label>

            {preview ? (
              <p className="mt-3 rounded-md bg-[var(--bg-field)] px-2 py-1.5 text-[11.5px] text-[var(--text-muted)]" data-seedaudio-preview="">
                {preview.path.split('/').pop()} · {preview.duration.toFixed(1)}s
              </p>
            ) : null}

            <details className="mt-3" open={showAdvanced} onToggle={(e) => setShowAdvanced((e.currentTarget as HTMLDetailsElement).open)}>
              <summary className="cursor-pointer text-[11.5px] text-[var(--text-faint)]">{t('audioGen.advanced')}</summary>
              <label className="mt-2 block">
                <span className={LABEL}>{t('audioGen.channel.label')}</span>
                <select value={channel} onChange={(e) => setChannel(e.target.value as 'app' | 'spec')} className={FIELD}>
                  <option value="app">{t('audioGen.channel.app')}</option>
                  <option value="spec">{t('audioGen.channel.spec')}</option>
                </select>
              </label>
              <p className="mt-1 text-[11px] text-[var(--text-faint)]">{t(`audioGen.channelHint.${channel}`)}</p>
              <label className={`${CHECK} mt-2`}>
                <input type="checkbox" checked={localInference} onChange={(e) => setLocalInference(e.target.checked)} className="accent-[var(--accent)]" />
                <span>{t('audioGen.localInference')}</span>
              </label>
              <p className="mt-1 text-[11px] text-[var(--text-faint)]">{t('audioGen.advancedHint')}</p>
            </details>
          </section>
        </div>

        {queueOpen ? (
          <div
            role="region"
            aria-label={t('audioGen.queue')}
            data-seedaudio-queue=""
            className="absolute bottom-[46px] left-3 right-3 z-10 max-h-[220px] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] p-2 shadow-[var(--shadow-lg)]"
          >
            <p className="mb-1 text-[11.5px] font-medium text-[var(--text-faint)]">{t('audioGen.queue')}</p>
            {tasks.length ? (
              <ul className="flex flex-col gap-1">
                {tasks.map((one: AudioTask) => {
                  const live = one.state === 'pending' || one.state === 'running';
                  return (
                    <li key={one.id} className="flex flex-col gap-0.5 text-[11.5px] text-[var(--text-muted)]">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate">{one.label}</span>
                        <span className="shrink-0 text-[var(--text-faint)]">
                          {t(`audioGen.task.${one.state}`)}
                          {one.state === 'running' ? ` ${Math.round(one.progress * 100)}%` : ''}
                          {one.state === 'pending' && one.position >= 0
                            ? ` · ${t('audioGen.taskPosition').replace('{n}', String(one.position + 1))}` : ''}
                        </span>
                        {live && onCancelTask ? (
                          <button
                            type="button"
                            onClick={() => onCancelTask(one.id)}
                            aria-label={`${t('audioGen.cancelTask')} — ${one.label}`}
                            className="shrink-0 rounded px-1.5 py-0.5 text-[11.5px] text-[var(--err)] hover:bg-[var(--bg-hover)]"
                          >
                            {t('audioGen.cancelTask')}
                          </button>
                        ) : null}
                      </div>
                      {/* what the service said: a job that only says 失败 leaves the person guessing which of the
                          five kinds of refusal it was (SPEC §10), and the message is already in their own words */}
                      {one.state === 'error' && one.error?.message ? (
                        <p className="break-words text-[11px] leading-snug text-[var(--err)]" title={one.error.message}>
                          {one.error.message}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[11.5px] text-[var(--text-faint)]">{t('audioGen.idle')}</p>
            )}
          </div>
        ) : null}

        <footer className="flex shrink-0 items-center gap-3 border-t border-[var(--border)] px-3 py-2">
          <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${STATUS_DOT[apiStatus]}`} />
            <span>{t(`audioGen.status.${apiStatus}`)}</span>
          </span>
          <button
            type="button"
            aria-expanded={queueOpen || undefined}
            onClick={() => setQueueOpen((open2) => !open2)}
            className="min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left text-[11.5px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)]"
          >
            {running.length ? t('audioGen.queued').replace('{n}', String(running.length)) : t('audioGen.idle')}
          </button>
          {problem ? <span role="alert" className="text-[11.5px] text-[var(--err)]">{problem}</span> : null}
          <button
            type="button"
            disabled={Boolean(problem) || noModel || !('request' in built)}
            onClick={() => { if ('request' in built && !noModel) onGenerate(built as BuiltRequest); }}
            className="flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {running.length ? <LoaderCircle size={13} className="animate-spin" /> : null}
            <span>{running.length ? t('audioGen.generating').replace('{n}', String(running.length)) : t('audioGen.generateButton')}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** The form a mode is showing, typed by mode (what the columns above read). */
export type { ModeForm };
