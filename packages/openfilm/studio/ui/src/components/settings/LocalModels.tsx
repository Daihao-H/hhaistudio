/**
 * Local services in Settings → Services: the service of the models that run on this computer (lib/local-models), its
 * chip last, before adding one. Unlike the others it is not connected: its card lists its models by what they are for,
 * each with where it stands, in its own color: not installed (Install; its last download failed, in red), coming (how
 * far), on, or off. A model opens its
 * own page in the card: who made it, what it does, its size, memory and license, where it is used, and managing it
 * (install, turn on or off, uninstall).
 *
 * The model-folder blocks above the list are per kind (tts/music/sfx): each kind has its own folders and its own
 * chosen .gguf. Selecting a scanned model there also writes the shared providers state, so every workbench follows at
 * once; "refresh all" re-scans all kinds and asks providers to re-read in the same click.
 */
import React from 'react';
import { ArrowLeft, AudioWaveform, Captions, ChevronRight, Cpu, ExternalLink, Mic, Music, RefreshCw, Scissors, Users } from 'lucide-react';
import { useT } from '@/i18n';
import { api, type BreezeStatus } from '@/api';
import { FOLDER_KINDS, LOCAL_KINDS, sizeText, useLocalModelFolders, type FolderActionResult, type FolderKind, type LocalKind, type LocalModel, type LocalModelsHook } from '@/lib/local-models';
import { useProviders } from '@/lib/providers';
import { safeExternalUrl } from '@/lib/upstream-links';
import { Card } from './ProvidersSection';
import { SettingsButton, SettingsSwitch, settingsError } from './ui';
import { ModelFolderSection } from './ModelFolderSection';

const KIND_ICON: Record<LocalKind, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>> = {
  asr: Captions, cutout: Scissors, music: Music, sfx: AudioWaveform, tts: Mic, clon: Users,
};

const chipClass = 'inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[14px] transition hover:border-[var(--border-strong)] hover:text-[var(--text)]';

/** Its chip among the services': a dot while a model is on. */
export function LocalModelsChip({ hook, onOpen }: { hook: LocalModelsHook; onOpen: () => void }) {
  const t = useT();
  const on = hook.models?.some((m) => m.on) ?? false;
  return (
    <button type="button" onClick={onOpen}
      className={`${chipClass} ${on ? 'border-[var(--border-strong)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'}`}>
      <Cpu size={15} strokeWidth={1.75} />
      {t('settings.local.name')}
      {on ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" aria-label={t('settings.local.on')} /> : null}
    </button>
  );
}

/** How far a model coming is, from 0 to 1. */
const progressOf = (m: LocalModel) => (m.installing ? Math.min(1, m.installing.bytes / m.bytes) : 0);

/** Where a model stands, in its color: grey not installed, the accent while coming, green on, hollow grey off. */
function Status({ model }: { model: LocalModel }) {
  const t = useT();
  if (model.installing) {
    const p = progressOf(model);
    return (
      <span className="flex items-center gap-2 text-[13px] text-[var(--accent)]">
        <span className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(p * 100)}%` }} /></span>
        {t('settings.local.installing').replace('{n}', String(Math.round(p * 100)))}
      </span>
    );
  }
  if (!model.installed) return <span className={`text-[13px] ${model.external || model.failed ? 'text-[var(--err)]' : 'text-[var(--text-faint)]'}`}>{t(model.external ? 'settings.local.noWeights' : model.failed ? 'settings.local.failed' : 'settings.local.none')}</span>;
  return model.on
    ? <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--ok)]"><span className="h-2 w-2 rounded-full bg-[var(--ok)]" />{t('settings.local.on')}</span>
    : <span className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]"><span className="h-2 w-2 rounded-full border-[1.5px] border-[var(--text-faint)]" />{t('settings.local.off')}</span>;
}

/**
 * Breeze TTS 2 是本机上的 VoiceLab 服务（studio/server/breeze.mjs），不是可下载的权重：它的状态、目录、端口与
 * 启动/停止都在这一行。目录只展示（服务端 prefs 里已有探测与默认值），不在这里改。
 */
function BreezeRow() {
  const t = useT();
  const [status, setStatus] = React.useState<BreezeStatus | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<'start' | 'stop' | null>(null);
  const read = React.useCallback(async () => {
    try { setStatus(await api.breezeStatus()); setProblem(null); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void read(); }, [read]);
  /* 模型加载要几分钟：加载中或正在启动时每 2 秒问一次，就绪后停下 */
  React.useEffect(() => {
    if (!status || status.ready || (!status.loading && !busy)) return;
    const timer = window.setTimeout(() => void read(), 2000);
    return () => window.clearTimeout(timer);
  }, [status, busy, read]);

  const start = async () => {
    setBusy('start'); setProblem(null);
    try { setStatus(await api.breezeStart()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const stop = async () => {
    setBusy('stop'); setProblem(null);
    try { setStatus((await api.breezeStop()).status); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const state = !status ? 'unknown'
    : problem || status.error ? 'failed'
      : !status.configured ? 'missing'
        : status.ready ? 'ready' : status.loading ? 'loading' : 'stopped';
  const text = state === 'unknown' ? '…'
    : state === 'failed' ? t('settings.local.breeze.state.failed')
      : state === 'missing' ? t('settings.local.breeze.state.missing')
        : state === 'ready' ? t('settings.local.breeze.state.ready')
          : state === 'loading'
            ? `${t('settings.local.breeze.state.loading')}${status?.progress == null ? '…' : ` ${Math.round((status.progress) * 100)}%`}`
            : t('settings.local.breeze.state.stopped');
  const tone = state === 'ready' ? 'bg-[var(--ok)]'
    : state === 'loading' ? 'bg-[var(--accent)]'
      : state === 'stopped' ? 'border border-[var(--text-faint)]'
        : state === 'unknown' ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--err)]';
  const said = problem ?? status?.error;
  return (
    <div className="-mx-2 flex items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[14.5px] font-medium text-[var(--text)]">{t('settings.local.breeze.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{status ? status.folder || t('settings.local.breeze.noFolder') : '…'}</span>
          {status ? <span className="shrink-0">{t('settings.local.breeze.port').replace('{port}', String(status.port))}</span> : null}
        </div>
        <div className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.breeze.license')}</div>
        {said ? <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--err)]">{said}</p> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void start()} disabled={busy !== null || !status?.configured || Boolean(status?.ready) || Boolean(status?.loading)}>
          {busy === 'start' ? t('settings.local.breeze.state.loading') : t('settings.local.breeze.start')}
        </SettingsButton>
        <SettingsButton onClick={() => void stop()} disabled={busy !== null || !status?.running}>{t('settings.local.breeze.stop')}</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void read()} disabled={busy !== null}>{t('settings.local.breeze.redetect')}</SettingsButton>
      </div>
    </div>
  );
}

/** Its card: the per-kind folder blocks, the models by what they are for, or one model's page. */
export function LocalModelsDialog({ hook, onClose }: { hook: LocalModelsHook; onClose: () => void }) {
  const t = useT();
  const [opened, setOpened] = React.useState<string | null>(null);
  const models = hook.models ?? [];
  /* the folders and the providers are both shared, module-level snapshots: a change here is seen by every open
     workbench without reopening it, and a scan: choice here becomes the providers' state for that kind */
  const folders = useLocalModelFolders();
  const providers = useProviders();
  /* one refusal message per kind, plus one for the whole re-scan */
  const [notices, setNotices] = React.useState<Partial<Record<LocalKind, string | null>>>({});
  const [refreshNotice, setRefreshNotice] = React.useState<string | null>(null);
  const page = models.find((m) => m.id === opened);
  if (page) return <Card label={page.name} onClose={onClose}><ModelPage model={page} hook={hook} onBack={() => setOpened(null)} /></Card>;

  /* the three refusals have their own words; anything else (the root itself refused) is said as the server said it */
  const say = (kind: FolderKind, result: FolderActionResult) => {
    const message = result.ok ? null
      : result.code === 'duplicate' ? t('settings.local.rootDir.duplicate')
        : result.code === 'folder-empty' ? t('settings.local.rootDir.noModel')
          : result.error ?? t('settings.local.rootDir.badPath');
    setNotices((kept) => ({ ...kept, [kind]: message }));
  };
  const pick = async (title: string) => {
    try { return await api.pickFolder(title); }
    catch (e) { setRefreshNotice(e instanceof Error && e.message ? e.message : String(e)); return null; }
  };
  const pickRoot = async (kind: FolderKind) => { const path = await pick(t('settings.local.rootDir.title')); if (path) say(kind, await folders.setRoot(kind, path)); };
  const addFolder = async (kind: FolderKind) => { const path = await pick(t('settings.local.rootDir.addFolder')); if (path) say(kind, await folders.addFolder(kind, path)); };
  const removeFolder = async (kind: FolderKind, path: string) => { say(kind, await folders.removeFolder(kind, path)); };

  /* 真源一元化：both a scan: choice and a downloaded model write the kind's per-kind selected (server) AND
     providers.state.model[kind] (the workbench's single source of truth), so every workbench follows at once.
     Only clearing the choice (id === null) leaves providers alone: that restores the provider's first model. */
  const selectModel = async (kind: FolderKind, id: string | null) => {
    /* a downloaded model that is not here yet (or is not turned on) cannot be chosen: the server would refuse it
       too, and that refusal would be silent — so say why, in the person's own words, and change nothing */
    if (id !== null && !id.startsWith('scan:')) {
      const one = models.find((m) => m.id === id);
      if (one && !one.installed) { say(kind, { ok: false, error: t('settings.local.notInstalled') }); return; }
      if (one && !one.on) { say(kind, { ok: false, error: t('settings.local.turnedOff') }); return; }
    }
    const scanId = id !== null && id.startsWith('scan:') ? id : null;
    const result = await folders.select(kind, scanId);
    if (!result.ok) { say(kind, result); return; }
    say(kind, { ok: true });
    if (id !== null) await providers.choose(kind, 'local', { model: id });
  };

  const refreshAll = async () => {
    setRefreshNotice(null);
    const ok = await folders.refreshAll();
    await providers.reload();
    setRefreshNotice(ok ? t('settings.local.rootDir.refreshed') : t('settings.local.rootDir.refreshFailed'));
  };

  const installed = models.filter((m) => m.installed).length;
  return (
    <Card label={t('settings.local.name')} onClose={onClose}>
      <div className="flex items-start gap-4 pr-8">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bg-field)] text-[var(--text)]"><Cpu size={24} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text)]">{t('settings.local.name')}</h2>
          <div className="mt-1 text-[13.5px] text-[var(--text-faint)]">
            {t('settings.local.tagline')}{installed ? ` · ${t('settings.local.count').replace('{n}', String(installed))}` : ''}
          </div>
        </div>
      </div>
      <p className="mt-5 text-[14.5px] leading-relaxed text-[var(--text-muted)]">{t('settings.local.intro')}</p>

      {FOLDER_KINDS.map((kind) => {
        const one = folders.data?.[kind];
        /* same 真源一元化 rule as the workbenches (AiGeneratePanel): the shared providers model wins when it is
           one of this kind's candidates, else this kind's per-kind selected. A downloaded model is written to
           providers only and clears folders.selected, so reading folders alone blanked the box right after a pick. */
        const candidates = models.filter((m) => m.kind === kind).map((m) => m.id)
          .concat((one?.models ?? []).map((m) => m.id));
        const source = providers.state?.model[kind] ?? one?.selected ?? null;
        const shownId = source && candidates.includes(source) ? source : null;
        return (
          <ModelFolderSection key={kind} kind={kind}
            rootPath={one?.root ?? null}
            extraFolders={one?.folders ?? []}
            onPickRoot={() => void pickRoot(kind)}
            onAddFolder={() => void addFolder(kind)}
            onRemoveFolder={(path) => void removeFolder(kind, path)}
            models={{ downloaded: models, scanned: one?.models ?? [] }}
            selectedId={shownId}
            onSelect={(id) => void selectModel(kind, id)}
            scanning={one === undefined && folders.data === null}
            rootExists={one?.rootExists ?? false}
            selectedLost={one?.selectedLost ?? false}
            notice={notices[kind] ?? null}
          />
        );
      })}
      <div className="mt-4 flex items-center gap-3">
        <SettingsButton onClick={() => void refreshAll()} disabled={folders.refreshing}>
          <span className="inline-flex items-center gap-1.5">
            <RefreshCw size={13} className={folders.refreshing ? 'animate-spin' : undefined} />
            {t(folders.refreshing ? 'settings.local.rootDir.refreshing' : 'settings.local.rootDir.refreshAll')}
          </span>
        </SettingsButton>
      </div>
      {refreshNotice ? <p className={`mt-2 ${refreshNotice === t('settings.local.rootDir.refreshFailed') ? settingsError : 'text-[13px] text-[var(--text-muted)]'}`}>{refreshNotice}</p> : null}
      {folders.problem ? <p className={settingsError}>{folders.problem}</p> : null}
      {/* a refusal of the providers (the model the server would not take) is said here too, not only in its own page */}
      {providers.problem ? <p className={settingsError}>{providers.problem}</p> : null}

      {LOCAL_KINDS.filter((kind) => models.some((m) => m.kind === kind)).map((kind) => {
        const Icon = KIND_ICON[kind];
        return (
          <section key={kind}>
            <h3 className="mb-1 mt-7 flex items-center gap-2 text-[13px] font-medium text-[var(--text-faint)]"><Icon size={14} strokeWidth={1.75} />{t(`settings.local.kinds.${kind}`)}</h3>
            <div className="flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {models.filter((m) => m.kind === kind && !(kind === 'tts' && m.id === 'breeze_tts_2')).map((m) => (
                <div key={m.id} role="button" tabIndex={0} onClick={() => setOpened(m.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpened(m.id); }}
                  className="-mx-2 flex cursor-pointer items-center gap-3 rounded-[8px] px-2 py-3 outline-none transition hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                  <div className="min-w-0 flex-1">
                    <div className={`truncate text-[14.5px] font-medium ${m.installed ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{m.name}</div>
                    <div className="mt-0.5 truncate text-[12.5px] text-[var(--text-faint)]">{m.by} · {sizeText(m.bytes)}{m.failed ? <span className="text-[var(--err)]"> · {t('settings.local.failed')}</span> : null}</div>
                  </div>
                  {!m.installed && !m.installing
                    ? m.external
                      /* its weights are looked for on this computer: there is nothing to download */
                      ? <span className="shrink-0 text-[12.5px] text-[var(--text-faint)]">{t('settings.local.noWeights')}</span>
                      : <SettingsButton onClick={(e) => { e.stopPropagation(); void hook.install(m.id); }}>{t('settings.local.install')}</SettingsButton>
                    : <Status model={m} />}
                  <ChevronRight size={16} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
                </div>
              ))}
              {/* Breeze TTS 2 是本机的 VoiceLab 服务：一行状态、目录、端口与启停，不是可下载的模型页 */}
              {kind === 'tts' ? <BreezeRow /> : null}
            </div>
          </section>
        );
      })}
      {hook.problem ? <p className={settingsError}>{hook.problem}</p> : null}
    </Card>
  );
}

/** One model's page: who made it and what it does, managing it, and its facts. */
function ModelPage({ model, hook, onBack }: { model: LocalModel; hook: LocalModelsHook; onBack: () => void }) {
  const t = useT();
  const Icon = KIND_ICON[model.kind];
  /* where it is published: only someone else's own address is drawn (口径 v7) */
  const siteUrl = safeExternalUrl(`https://${model.site}`);
  const facts: [string, React.ReactNode][] = [
    [t('settings.local.facts.kind'), t(`settings.local.kinds.${model.kind}`)],
    [t('settings.local.facts.size'), sizeText(model.bytes)],
    [t('settings.local.facts.memory'), t('settings.local.facts.memoryValue').replace('{n}', String(model.memoryMb))],
    [t('settings.local.facts.license'), model.license],
    [t('settings.local.facts.where'), t(`settings.local.where.${model.kind}`)],
  ];
  return (
    <>
      <button type="button" onClick={onBack} className="-ml-1 mb-4 flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-[13px] text-[var(--text-muted)] transition hover:text-[var(--text)]">
        <ArrowLeft size={14} />{t('settings.local.name')}
      </button>
      <div className="flex items-start gap-4 pr-8">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bg-field)] text-[var(--text)]"><Icon size={22} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text)]">{model.name}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px]">
            {siteUrl ? (
              <a href={siteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--text-faint)] transition hover:text-[var(--text)]">
                {t('settings.local.by').replace('{who}', model.by)}<ExternalLink size={11} />
              </a>
            ) : (
              <span className="inline-flex items-center gap-1 text-[var(--text-faint)]">{t('settings.local.by').replace('{who}', model.by)}</span>
            )}
            <Status model={model} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          {model.installed ? <SettingsSwitch checked={model.on} onChange={(on) => void hook.turn(model.id, on)} label={t('settings.local.enabled')} />
            : model.installing ? null
              : model.external ? <span className="text-[12.5px] text-[var(--text-faint)]">{t('settings.local.noWeights')}</span>
                : <SettingsButton variant="primary" onClick={() => void hook.install(model.id)}>{t(model.failed ? 'settings.local.retry' : 'settings.local.installSize').replace('{size}', sizeText(model.bytes))}</SettingsButton>}
        </div>
      </div>
      {model.installing ? (
        <div className="mt-5">
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(progressOf(model) * 100)}%` }} /></div>
          <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">{t('settings.local.downloaded').replace('{done}', sizeText(model.installing.bytes)).replace('{size}', sizeText(model.bytes))}</p>
        </div>
      ) : null}
      <p className="mt-5 text-[14.5px] leading-relaxed text-[var(--text-muted)]">{t(`settings.local.about.${model.id}`)}</p>
      <div className="mt-6 flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {facts.map(([label, value]) => (
          <div key={label} className="flex items-start gap-3 py-3">
            <span className="w-[132px] shrink-0 text-[14px] text-[var(--text-faint)]">{label}</span>
            <span className="min-w-0 flex-1 text-[14px] leading-relaxed text-[var(--text)]">{value}</span>
          </div>
        ))}
      </div>
      {model.installed ? (
        <div className="mt-5 flex items-center justify-between gap-3">
          {model.builtIn ? <p className="text-[13px] text-[var(--text-faint)]">{t('settings.local.builtIn')}</p> : (
            <SettingsButton variant="quiet" className="-ml-3.5 !text-[var(--err)]" onClick={() => void hook.remove(model.id)}>{t('settings.local.remove')}</SettingsButton>
          )}
        </div>
      ) : null}
      {hook.problem ? <p className={settingsError}>{hook.problem}</p> : null}
    </>
  );
}
