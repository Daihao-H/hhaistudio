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
import { ArrowLeft, AudioWaveform, Captions, ChevronRight, Clapperboard, Cpu, ExternalLink, Image as ImageIcon, Mic, Music, RefreshCw, Scissors, Users } from 'lucide-react';
import { useT } from '@/i18n';
import { api, type AceMusicStatus, type BreezeStatus, type EngineScanKind, type EngineScanResult, type IndexTtsStatus, type MossDep, type MossDepsJob, type MossDepsState, type MossDownloadJob, type MossRuntimeState, type MossStatus, type SeedVcStatus, type TelaStatus } from '@/api';
import { FOLDER_KINDS, LOCAL_KINDS, sizeText, useLocalModelFolders, type FolderActionResult, type FolderKind, type LocalKind, type LocalModel, type LocalModelsHook } from '@/lib/local-models';
import { useProviders } from '@/lib/providers';
import { safeExternalUrl } from '@/lib/upstream-links';
import { Card } from './ProvidersSection';
import { SettingsButton, SettingsSegmented, SettingsSwitch, settingsError } from './ui';
import { LibraryImport } from './LibraryImport';
import { ModelFolderSection } from './ModelFolderSection';

const KIND_ICON: Record<LocalKind, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>> = {
  asr: Captions, cutout: Scissors, image: ImageIcon, music: Music, sfx: AudioWaveform, tts: Mic, clon: Users,
};

const chipClass = 'inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13px] transition hover:border-[var(--border-strong)] hover:text-[var(--text)]';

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
  const [busy, setBusy] = React.useState<'start' | 'stop' | 'folder' | null>(null);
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
  /* 目录以前只能看：新电脑盘符不一样时，VoiceLab 就非得跟它猜的那几个位置对不上。现在能选、能扫 */
  const choose = async () => {
    const path = await api.pickFolder(t('settings.local.breeze.pick'), status?.folder || undefined).catch(() => null);
    if (!path) return;
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.breezeSetFolder(path)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const scan = useEngineScan('voicelab', status?.folder);
  const adopt = async (folder: string) => {
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.breezeSetFolder(folder)); scan.reset(); }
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
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.breeze.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{status ? status.folder || t('settings.local.breeze.noFolder') : '…'}</span>
          {status ? <span className="shrink-0">{t('settings.local.breeze.port').replace('{port}', String(status.port))}</span> : null}
        </div>
        <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.breeze.license')}</div>
        {said ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{said}</p> : null}
        <EngineScanPanel scan={scan} onUse={adopt} disabled={busy !== null} />
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void choose()} disabled={busy !== null}>{t('settings.local.breeze.pick')}</SettingsButton>
        <SettingsButton onClick={() => void scan.run()} disabled={busy !== null}>
          {scan.busy ? t('settings.local.scan.scanning') : t('settings.local.scan.scan')}
        </SettingsButton>
        <SettingsButton onClick={() => void start()} disabled={busy !== null || !status?.configured || Boolean(status?.ready) || Boolean(status?.loading)}>
          {busy === 'start' ? t('settings.local.breeze.state.loading') : t('settings.local.breeze.start')}
        </SettingsButton>
        <SettingsButton onClick={() => void stop()} disabled={busy !== null || !status?.running}>{t('settings.local.breeze.stop')}</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void read()} disabled={busy !== null}>{t('settings.local.breeze.redetect')}</SettingsButton>
      </div>
    </div>
  );
}


/**
 * Seed-VC v2 是本机上的变声服务（studio/server/seedvc.mjs），和 Breeze 一样不是可下载的权重：
 * 状态、目录、端口与启动/停止都在这一行；目录可以在这里指定。
 */
function SeedVcRow() {
  const t = useT();
  const [status, setStatus] = React.useState<SeedVcStatus | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<'start' | 'stop' | 'folder' | null>(null);
  const read = React.useCallback(async () => {
    try { setStatus(await api.seedvcStatus()); setProblem(null); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void read(); }, [read]);
  /* 模型加载要一两分钟：加载中或正在启动时每 2 秒问一次，就绪后停下 */
  React.useEffect(() => {
    if (!status || status.ready || (!status.loading && !busy)) return;
    const timer = window.setTimeout(() => void read(), 2000);
    return () => window.clearTimeout(timer);
  }, [status, busy, read]);

  const start = async () => {
    setBusy('start'); setProblem(null);
    try { setStatus(await api.seedvcStart()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const stop = async () => {
    setBusy('stop'); setProblem(null);
    try { setStatus((await api.seedvcStop()).status); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const choose = async () => {
    const path = await api.pickFolder(t('settings.local.seedvc.pick'), status?.folder || undefined).catch(() => null);
    if (!path) return;
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.seedvcSetFolder(path)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const state = !status ? 'unknown'
    : problem || status.error ? 'failed'
      : !status.configured ? 'missing'
        : status.ready ? 'ready' : status.loading ? 'loading' : 'stopped';
  const text = state === 'unknown' ? '…'
    : state === 'failed' ? t('settings.local.seedvc.state.failed')
      : state === 'missing' ? t('settings.local.seedvc.state.missing')
        : state === 'ready' ? t('settings.local.seedvc.state.ready')
          : state === 'loading' ? t('settings.local.seedvc.state.loading')
            : t('settings.local.seedvc.state.stopped');
  const tone = state === 'ready' ? 'bg-[var(--ok)]'
    : state === 'loading' ? 'bg-[var(--accent)]'
      : state === 'stopped' ? 'border border-[var(--text-faint)]'
        : state === 'unknown' ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--err)]';
  const said = problem ?? status?.error;
  return (
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.seedvc.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{status ? status.folder || t('settings.local.seedvc.noFolder') : '…'}</span>
          {status ? <span className="shrink-0">{t('settings.local.seedvc.port').replace('{port}', String(status.port))}</span> : null}
        </div>
        <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.seedvc.license')}</div>
        {said ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{said}</p> : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void choose()} disabled={busy !== null}>{t('settings.local.seedvc.pick')}</SettingsButton>
        <SettingsButton onClick={() => void start()} disabled={busy !== null || !status?.configured || Boolean(status?.ready) || Boolean(status?.loading)}>
          {busy === 'start' ? t('settings.local.seedvc.state.loading') : t('settings.local.seedvc.start')}
        </SettingsButton>
        <SettingsButton onClick={() => void stop()} disabled={busy !== null || !status?.running}>{t('settings.local.seedvc.stop')}</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void read()} disabled={busy !== null}>{t('settings.local.seedvc.redetect')}</SettingsButton>
      </div>
    </div>
  );
}

/**
 * IndexTTS 2 是本机上的服务（studio/server/indextts.mjs），和 Breeze 一样不是可下载的权重：状态、目录、端口与
 * 启动/停止都在这一行；目录可以在这里指定（服务器用 server.py + start_server.bat 校验它）。
 */
function IndexTtsRow() {
  const t = useT();
  const [status, setStatus] = React.useState<IndexTtsStatus | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<'start' | 'stop' | 'folder' | null>(null);
  const read = React.useCallback(async () => {
    try { setStatus(await api.indexttsStatus()); setProblem(null); }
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
    try { setStatus(await api.indexttsStart()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const stop = async () => {
    setBusy('stop'); setProblem(null);
    try { setStatus((await api.indexttsStop()).status); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const choose = async () => {
    const path = await api.pickFolder(t('settings.local.indextts.pick'), status?.folder || undefined).catch(() => null);
    if (!path) return;
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.indexttsSetFolder(path)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  /* 扫描到的目录走同一个写回接口，所以和「选文件夹」结果一样 */
  const scan = useEngineScan('indextts', status?.folder);
  const adopt = async (folder: string) => {
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.indexttsSetFolder(folder)); scan.reset(); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const state = !status ? 'unknown'
    : problem || status.error ? 'failed'
      : !status.configured && !status.running ? 'missing'
        : status.ready ? 'ready' : status.loading ? 'loading' : 'stopped';
  const text = state === 'unknown' ? '…'
    : state === 'failed' ? t('settings.local.indextts.state.failed')
      : state === 'missing' ? t('settings.local.indextts.state.missing')
        : state === 'ready' ? t('settings.local.indextts.state.ready')
          : state === 'loading' ? t('settings.local.indextts.state.loading')
            : t('settings.local.indextts.state.stopped');
  const tone = state === 'ready' ? 'bg-[var(--ok)]'
    : state === 'loading' ? 'bg-[var(--accent)]'
      : state === 'stopped' ? 'border border-[var(--text-faint)]'
        : state === 'unknown' ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--err)]';
  const said = problem ?? status?.error;
  return (
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.indextts.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{status ? status.folder || t('settings.local.indextts.noFolder') : '…'}</span>
          {status ? <span className="shrink-0">{t('settings.local.indextts.port').replace('{port}', String(status.port))}</span> : null}
        </div>
        <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.indextts.license')}</div>
        {said ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{said}</p> : null}
        <EngineScanPanel scan={scan} onUse={adopt} disabled={busy !== null} />
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void choose()} disabled={busy !== null}>{t('settings.local.indextts.pick')}</SettingsButton>
        <SettingsButton onClick={() => void scan.run()} disabled={busy !== null}>
          {scan.busy ? t('settings.local.scan.scanning') : t('settings.local.scan.scan')}
        </SettingsButton>
        <SettingsButton onClick={() => void start()} disabled={busy !== null || !status?.configured || Boolean(status?.ready) || Boolean(status?.loading)}>
          {busy === 'start' ? t('settings.local.indextts.state.loading') : t('settings.local.indextts.start')}
        </SettingsButton>
        <SettingsButton onClick={() => void stop()} disabled={busy !== null || !status?.running}>{t('settings.local.indextts.stop')}</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void read()} disabled={busy !== null}>{t('settings.local.indextts.redetect')}</SettingsButton>
      </div>
    </div>
  );
}

/**
 * ACE Music V1 Flash 是本机上的音乐服务（studio/server/ace-music.mjs）：它和 Breeze、IndexTTS 一样不是可下载的权重，
 * 状态、目录、端口与启停都在这一行；目录可以在这里指定（服务器校验 acemusic-windows-amd64\acemusic.exe 与 models）。
 * 首次启动要联网自举 uv/Python/torch（约 2.2 GB，几分钟），所以加载中每 2 秒问一次，并把「为什么还没好」摆在下面。
 */
function AceMusicRow() {
  const t = useT();
  const [status, setStatus] = React.useState<AceMusicStatus | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<'start' | 'stop' | 'folder' | null>(null);
  const read = React.useCallback(async () => {
    try { setStatus(await api.aceMusicStatus()); setProblem(null); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void read(); }, [read]);
  /* 起服务与模型加载都要几分钟：正在启动、或加载中就每 2 秒问一次，就绪后停下 */
  React.useEffect(() => {
    if (!status || status.ready || (!status.loading && !busy)) return;
    const timer = window.setTimeout(() => void read(), 2000);
    return () => window.clearTimeout(timer);
  }, [status, busy, read]);

  const start = async () => {
    setBusy('start'); setProblem(null);
    try { setStatus(await api.aceMusicStart()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const stop = async () => {
    setBusy('stop'); setProblem(null);
    try { setStatus((await api.aceMusicStop()).status); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const choose = async () => {
    const path = await api.pickFolder(t('settings.local.aceMusic.pick'), status?.folder || undefined).catch(() => null);
    if (!path) return;
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.aceMusicSetFolder(path)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  /* 准备模型（wake）：没起就起、冷着的就唤醒，等到 ready 才回答 —— 按钮在这段时间禁用；进度由上面的轮询如实显示 */
  const [waking, setWaking] = React.useState(false);
  const wake = async () => {
    setWaking(true); setProblem(null);
    try { await api.aceMusicWake(); await read(); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setWaking(false); }
  };
  /* 语言模型的量化位宽（prefs.aceBits）：INT8 是默认（音质优先），INT4 出歌快些但音质略降。
     位宽只在加载时定，所以改档时服务端会把正在跑的服务停掉，下次「准备模型」按新位宽起。 */
  const [bits, setBits] = React.useState<4 | 8>(8);
  React.useEffect(() => {
    void api.prefs().then((p) => setBits(p.aceBits === 4 ? 4 : 8)).catch(() => { /* 读不到就按默认 INT8 显示 */ });
  }, []);
  const changeBits = async (value: string) => {
    const want: 4 | 8 = value === '4' ? 4 : 8;
    if (want === bits) return;
    setBits(want); setProblem(null);
    try { await api.setPrefs({ aceBits: want }); await read(); }
    catch (e) { setBits(want === 4 ? 8 : 4); setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const scan = useEngineScan('ace', status?.folder);
  const adopt = async (folder: string) => {
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.aceMusicSetFolder(folder)); scan.reset(); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const state = !status ? 'unknown'
    : problem || status.error || status.readiness === 'failed' ? 'failed'
      : !status.configured && !status.running ? 'missing'
        : status.ready ? 'ready' : status.loading ? 'loading' : 'stopped';
  const text = state === 'unknown' ? '…'
    : state === 'failed' ? t('settings.local.aceMusic.state.failed')
      : state === 'missing' ? t('settings.local.aceMusic.state.missing')
        : state === 'ready' ? t('settings.local.aceMusic.state.ready')
          : state === 'loading' ? t('settings.local.aceMusic.state.loading')
            : t('settings.local.aceMusic.state.stopped');
  const tone = state === 'ready' ? 'bg-[var(--ok)]'
    : state === 'loading' ? 'bg-[var(--accent)]'
      : state === 'stopped' ? 'border border-[var(--text-faint)]'
        : state === 'unknown' ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--err)]';
  const said = problem ?? status?.error;
  return (
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.aceMusic.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{status ? status.folder || t('settings.local.aceMusic.noFolder') : '…'}</span>
          {status ? <span className="shrink-0">{t('settings.local.aceMusic.port').replace('{port}', String(status.port))}</span> : null}
        </div>
        <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.aceMusic.license')}</div>
        {/* 语言模型位宽（prefs.aceBits）：换档要重新加载，所以下面会看到服务被停掉、再点「准备模型」 */}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-faint)]">
          <span className="shrink-0">{t('settings.local.aceMusic.bits')}</span>
          <SettingsSegmented label={t('settings.local.aceMusic.bits')} value={bits === 4 ? '4' : '8'}
            options={[{ value: '8', label: 'INT8' }, { value: '4', label: 'INT4' }]}
            onChange={(v) => void changeBits(v)} />
          <span className="min-w-0 text-[12px] leading-relaxed">{t('settings.local.aceMusic.bitsNote')}</span>
        </div>
        {/* 还没就绪时把「为什么慢」说清楚：首次启动是联网自举，不是卡住了 */}
        {status && !status.ready ? <div className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.aceMusic.bootstrap')}</div> : null}
        {status?.message && state !== 'ready' ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-muted)]">{status.message}</p> : null}
        {said ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{said}</p> : null}
        <EngineScanPanel scan={scan} onUse={adopt} disabled={busy !== null} />
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void choose()} disabled={busy !== null}>{t('settings.local.aceMusic.pick')}</SettingsButton>
        <SettingsButton onClick={() => void scan.run()} disabled={busy !== null}>
          {scan.busy ? t('settings.local.scan.scanning') : t('settings.local.scan.scan')}
        </SettingsButton>
        <SettingsButton onClick={() => void wake()} disabled={busy !== null || waking || Boolean(status?.ready)}>
          {waking ? '…' : t('aiAudio.wake.label')}
        </SettingsButton>
        <SettingsButton onClick={() => void start()} disabled={busy !== null || !status?.configured || Boolean(status?.ready) || Boolean(status?.loading)}>
          {busy === 'start' ? t('settings.local.aceMusic.state.loading') : t('settings.local.aceMusic.start')}
        </SettingsButton>
        <SettingsButton onClick={() => void stop()} disabled={busy !== null || !status?.running}>{t('settings.local.aceMusic.stop')}</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void read()} disabled={busy !== null}>{t('settings.local.aceMusic.redetect')}</SettingsButton>
      </div>
    </div>
  );
}

/**
 * 「扫描目录」：一处实现，四行共用（Tela / ACE / VoiceLab / IndexTTS）。
 *
 * 之前只有 Tela 行有一套「选根 → 扫 → 列候选 → 采用」，另外三个引擎只能手填路径；同一件事在四个地方各有各的
 * 写法。扫描本身是只读的：只往后端要一份候选（local-engines/scan），谁当目录由各引擎自己的接口写 prefs。
 */
function useEngineScan(kind: EngineScanKind, startFrom?: string) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<EngineScanResult | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  /* 用系统选择器选根目录，省得手打路径；起点是当前配置的那个目录 */
  const run = async () => {
    const root = await api.pickFolder(t('settings.local.scan.pick'), startFrom || undefined).catch(() => null);
    if (!root) return;
    setBusy(true); setProblem(null); setResult(null);
    try { setResult(await api.engineScan(kind, root)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const reset = () => { setResult(null); setProblem(null); };
  return { busy, result, problem, run, reset };
}

/** 扫描结果：扫了哪个根、找到几个、每个候选一行 + 「用这个」。Tela 多两列（权重齐没齐、撑得起哪些基座）。 */
function EngineScanPanel({ scan, onUse, disabled }: {
  scan: ReturnType<typeof useEngineScan>;
  onUse: (folder: string) => void | Promise<void>;
  disabled?: boolean;
}) {
  const t = useT();
  const { result, problem } = scan;
  if (problem) return <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{problem}</p>;
  if (!result) return null;
  return (
    <div className="mt-2 rounded-[8px] bg-[var(--bg-field)] p-2">
      <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--text-muted)]">
        <span className="min-w-0 truncate">{result.root}</span>
        <span className="shrink-0">{result.found.length} {t('settings.local.scan.hits')}</span>
        {result.truncated ? <span className="shrink-0 text-[var(--text-faint)]">{t('settings.local.scan.truncated')}</span> : null}
      </div>
      {result.found.length === 0 ? (
        <div className="mt-1 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.scan.none')}</div>
      ) : (
        <ul className="mt-1 space-y-1">
          {result.found.map((one) => (
            <li key={one.folder} className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="min-w-0 flex-1 truncate text-[var(--text)]">{one.folder}</span>
              {typeof one.weights === 'number' && typeof one.of === 'number'
                ? <span className="shrink-0 text-[var(--text-faint)]">{one.weights}/{one.of}</span> : null}
              {one.bases?.length ? <span className="shrink-0 text-[var(--text-faint)]">{one.bases.join(' · ')}</span> : null}
              <SettingsButton onClick={() => void onUse(one.folder)} disabled={disabled}>{t('settings.local.scan.use')}</SettingsButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Tela 引擎（studio/server/tela.mjs）：H3 视频那一支的 C++/CUDA 实现。
 *
 * 和另外两行最大的不同：这里没有「启动 / 停止」。Tela 每个任务一个进程，跑完就退，所以设置页能说的事只有
 * 「装没装、权重齐不齐、能不能出片」——不存在的常驻状态不该在界面上有个开关。
 */
function TelaRow() {
  const t = useT();
  const [status, setStatus] = React.useState<TelaStatus | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<'folder' | 'doctor' | 'stop' | null>(null);
  const [doctor, setDoctor] = React.useState<string | null>(null);
  /* 扫描：给一个根目录，后端找出里面所有 Tela 安装。存在的意义是「库不一定会落在自动探测认的那几种布局里」
     —— 别人装的、移动硬盘里的、自己起名的目录，都能这样被收编进来。 */
  const scan = useEngineScan('tela', status?.folder);
  const read = React.useCallback(async () => {
    try { setStatus(await api.telaStatus()); setProblem(null); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void read(); }, [read]);

  const choose = async () => {
    const path = await api.pickFolder(t('settings.local.tela.pick'), status?.folder || undefined).catch(() => null);
    if (!path) return;
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.telaFolder(path)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const chooseModels = async () => {
    const path = await api.pickFolder('选择 Tela 权重目录（含 diffusion_models / text_encoders / vae / loras 子目录）', status?.models || undefined).catch(() => null);
    if (!path) return;
    setBusy('folder'); setProblem(null);
    try {
      await api.setPrefs({ telaModelsDir: path });
      await read();
    } catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const resetModels = async () => {
    setBusy('folder'); setProblem(null);
    try {
      await api.setPrefs({ telaModelsDir: null });
      await read();
    } catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  /* doctor 会真加载 CUDA、要几秒：只在点的时候跑，结果留在下面一块等宽文字里 */
  const runDoctor = async () => {
    setBusy('doctor'); setProblem(null); setDoctor(null);
    try { const said = await api.telaDoctor(); setDoctor(said.doctor); setStatus(said.status); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  /* 扫描：先选根目录，再让后端去找（useEngineScan，与另外三个引擎共用） */
  /* 采用扫描到的目录：走的是和「选文件夹」同一个接口，所以 prefs 会被记下来 */
  const adopt = async (folder: string) => {
    setBusy('folder'); setProblem(null);
    try { setStatus(await api.telaFolder(folder)); scan.reset(); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const stopLeftovers = async () => {
    setBusy('stop'); setProblem(null);
    try { const said = await api.telaStop(); setStatus(said.status); setDoctor(null); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const state = !status ? 'unknown' : problem ? 'failed' : !status.installed ? 'missing' : status.ready ? 'ready' : 'incomplete';
  const text = state === 'unknown' ? '…'
    : state === 'failed' ? t('settings.local.tela.state.failed')
      : state === 'missing' ? t('settings.local.tela.state.missing')
        : state === 'ready' ? t('settings.local.tela.state.ready')
          : t('settings.local.tela.state.incomplete');
  const tone = state === 'ready' ? 'bg-[var(--ok)]'
    : state === 'unknown' ? 'bg-[var(--bg-pressed)]'
      : state === 'incomplete' ? 'bg-[var(--accent)]' : 'bg-[var(--err)]';
  const said = problem;
  return (
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.tela.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{status ? status.folder || t('settings.local.tela.noFolder') : '…'}</span>
          {status?.version ? <span className="shrink-0">{status.version}</span> : null}
          {status?.bytes ? <span className="shrink-0">{sizeText(status.bytes)}</span> : null}
        </div>
        <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.tela.license')}</div>
        {/* 一份 H3 权重和一个 MOSS 权重不可能同时躺在 12 GB 里：这一行说的就是这件事怎么被处理 */}
        <div className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.tela.lease')}</div>
        {status ? (
          <div className="mt-1 space-y-0.5 text-[13px] leading-relaxed text-[var(--text-faint)]">
            <div className="truncate font-mono" title={status.models}>权重目录：{status.models}</div>
            {status.modelDirs && status.modelDirs.length > 1 ? <div className="break-all">合并查找：{status.modelDirs.join(' ； ')}</div> : null}
            <div>权重放 C 盘 SSD：放进 C:\AI\tela-models 会被自动找到（或在右侧“权重目录”手动指定任意 SSD 目录）；没指定时会按 安装目录 models → C:\AI\tela-models → 库内 video\minimax-h3 合并查找。</div>
          </div>
        ) : null}
        {status?.gpuIssue ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--warn,#e0a458)]">{status.gpuIssue}</p> : null}
        {status && status.missing.length ? (
          <ul className="mt-1 space-y-0.5 text-[13px] leading-relaxed text-[var(--text-muted)]">
            {status.missing.map((one) => <li key={one.file} className="truncate">· {one.folder}/{one.file}</li>)}
          </ul>
        ) : null}
        {said ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{said}</p> : null}
        <EngineScanPanel scan={scan} onUse={adopt} disabled={busy !== null} />
        {doctor ? (
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-[8px] bg-[var(--bg-field)] p-2 text-[12px] leading-relaxed text-[var(--text-muted)]">{doctor}</pre>
        ) : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void choose()} disabled={busy !== null}>{t('settings.local.tela.pick')}</SettingsButton>
        <SettingsButton onClick={() => void chooseModels()} disabled={busy !== null}>权重目录</SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void resetModels()} disabled={busy !== null}>自动找权重</SettingsButton>
        <SettingsButton onClick={() => void runDoctor()} disabled={busy !== null || !status?.installed}>
          {busy === 'doctor' ? t('settings.local.tela.doctoring') : t('settings.local.tela.doctor')}
        </SettingsButton>
        <SettingsButton onClick={() => void stopLeftovers()} disabled={busy !== null}>{t('settings.local.tela.stop')}</SettingsButton>
        <SettingsButton onClick={() => void scan.run()} disabled={busy !== null}>
          {scan.busy ? t('settings.local.scan.scanning') : t('settings.local.scan.scan')}
        </SettingsButton>
        <SettingsButton variant="quiet" onClick={() => void read()} disabled={busy !== null}>{t('settings.local.tela.redetect')}</SettingsButton>
      </div>
    </div>
  );
}

/**
 * SheetSage2 是复刻一首没带谱的歌要用的转谱器（studio/server/ace-music.mjs 的 coverStatus/coverSetup）：
 * 状态、目录与许可说明都在这一块。权重是 CC BY-NC 4.0（仅限非商用），目录由用户自己填、不内置分发（Q5）。
 */
function SheetSage2Row() {
  const t = useT();
  const [status, setStatus] = React.useState<{ ready: boolean; folder: string; device: string; error?: string } | null>(null);
  const [draft, setDraft] = React.useState('');
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const read = React.useCallback(async () => {
    try {
      const said = await api.aceMusicCoverStatus();
      setStatus(said);
      setDraft((kept) => kept || said.folder || '');
      setProblem(said.error ?? null);
    } catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void read(); }, [read]);
  const save = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true); setProblem(null);
    try { setStatus(await api.aceMusicCoverSetup(draft.trim())); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const state = !status ? 'unknown' : status.ready ? 'ready' : status.folder ? 'invalid' : 'missing';
  const text = state === 'unknown' ? '…'
    : state === 'ready' ? t('settings.local.sheetsage2.state.ready')
      : state === 'invalid' ? t('settings.local.sheetsage2.state.invalid')
        : t('settings.local.sheetsage2.state.missing');
  const tone = state === 'ready' ? 'bg-[var(--ok)]' : state === 'invalid' || state === 'missing' ? 'bg-[var(--err)]' : 'bg-[var(--bg-pressed)]';
  const said = problem ?? status?.error;
  return (
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.sheetsage2.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        {status?.folder ? <div className="mt-0.5 min-w-0 truncate text-[13px] text-[var(--text-faint)]">{status.folder}</div> : null}
        <label className="mt-1.5 block text-[12px] font-medium text-[var(--text-faint)]" htmlFor="settings-sheetsage2-folder">{t('settings.local.sheetsage2.folder')}</label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input id="settings-sheetsage2-folder" data-sheetsage2-folder="" value={draft}
            onChange={(e) => setDraft(e.target.value)} placeholder={t('settings.local.sheetsage2.folderPlaceholder')}
            className="min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
          <SettingsButton onClick={() => void save()} disabled={busy || !draft.trim()}>
            {busy ? '…' : t('settings.local.sheetsage2.save')}
          </SettingsButton>
        </div>
        {/* 许可与代价必须写在这里（X2：与生成面板的说明块各写一遍，不许「点了再说」） */}
        <div className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('aiAudio.cover.sheetsage2Body')}</div>
        {said ? <p className="mt-1 text-[13px] leading-relaxed text-[var(--err)]">{said}</p> : null}
      </div>
    </div>
  );
}

/** MOSS-Image: a ComfyUI beside Studio with the person's own weights (D-14). Not a library model, so it has its own
    row: where ComfyUI is, where the weights are, whether it answers, and the three files it needs. */
function MossRow() {
  const t = useT();
  const [status, setStatus] = React.useState<MossStatus | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<'start' | 'stop' | 'folder' | 'weights' | 'port' | null>(null);
  /* 热加载与空闲释放（studio/server/prefs.mjs，gpu-lease.mjs）：开关是全局偏好，不是这一台 ide 的。
     勾上＝留着模型（releaseAfterJob 'idle'，空闲到下面那个时间再卸）；不勾＝每轮生成完立刻卸（'always'，默认）。 */
  const [warm, setWarm] = React.useState<{ keep: boolean; idleMs: number } | null>(null);
  /* B1：空闲到点之后是只卸模型（旧行为）还是连 ComfyUI 进程一起停（默认，省下常驻的那台 Python） */
  const [stayLaunched, setStayLaunched] = React.useState<boolean | null>(null);
  /* 为其他程序预留显存（server/prefs.mjs 的 reserveVram，服务端 vramReserve()）：只有这一档 2.5 GB。
     保存值 ≠ 当前运行值：引擎在跑时切换只落偏好，参数在下一次启动内置引擎时带上；保存失败把界面恢复成原值。 */
  const [reserve, setReserve] = React.useState<boolean | null>(null);
  const [reserveSaved, setReserveSaved] = React.useState(false);
  React.useEffect(() => {
    void api.prefs().then((p) => setWarm({
      keep: p.releaseAfterJob ? p.releaseAfterJob !== 'always' : p.mossKeepWarm !== false,
      idleMs: typeof p.mossIdleReleaseMs === 'number' ? p.mossIdleReleaseMs : 15 * 60 * 1000,
    })).catch(() => { /* 读不到就按默认显示，不挡这一行 */ });
    void api.prefs().then((p) => setReserve(p.reserveVram === true)).catch(() => setReserve(false));
    void api.prefs().then((p) => setStayLaunched(p.mossStayLaunched === true)).catch(() => setStayLaunched(false));
  }, []);
  const saveReserve = async (on: boolean) => {
    const was = reserve === true;
    setReserve(on);
    setReserveSaved(false);
    setProblem(null);
    try {
      await api.setPrefs({ reserveVram: on });
      setReserveSaved(true);
      void read();
    } catch (e) {
      setReserve(was);
      setProblem(e instanceof Error && e.message ? e.message : String(e));
    }
  };
  const saveWarm = async (patch: { releaseAfterJob?: 'always' | 'idle' | 'never'; mossIdleReleaseMs?: number }) => {
    setWarm((w) => (w ? { keep: (patch.releaseAfterJob ?? (w.keep ? 'idle' : 'always')) !== 'always', idleMs: patch.mossIdleReleaseMs ?? w.idleMs } : w));
    try { await api.setPrefs(patch); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const saveStayLaunched = async (on: boolean) => {
    const was = stayLaunched === true;
    setStayLaunched(on);
    try { await api.setPrefs({ mossStayLaunched: on }); }
    catch (e) { setStayLaunched(was); setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  /* 立即卸载模型、把显存还回去；不动用户自己启动的 ComfyUI 进程（studio/server/moss.mjs 的 releaseIdleVram） */
  const release = async () => {
    setBusy('stop'); setProblem(null);
    try {
      const done = await api.mossRelease();
      setStatus(done.status);
      if (done.reason === 'busy') setProblem(t('settings.local.moss.releaseBusy'));
    } catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const read = React.useCallback(async () => {
    try { setStatus(await api.mossStatus()); setProblem(null); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void read(); }, [read]);
  /* 三个权重可以按需下载（src/local-image-download.mjs）：任务在服务端跑，这里只读它的进度 */
  const [jobs, setJobs] = React.useState<MossDownloadJob[]>([]);
  const readJobs = React.useCallback(async () => {
    try { setJobs((await api.mossDownloads()).jobs); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void readJobs(); }, [readJobs]);
  const pending = jobs.some((j) => j.state === 'running' || j.state === 'verifying');
  React.useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => void readJobs(), 1000);
    return () => window.clearTimeout(timer);
  }, [pending, jobs, readJobs]);
  /* 下完（校验通过、落了盘）再读一次状态，让三个权重的点变绿 */
  const doneCount = jobs.filter((j) => j.state === 'done').length;
  React.useEffect(() => { if (doneCount) void read(); }, [doneCount, read]);
  const download = async (key: string) => {
    setProblem(null);
    try { setJobs((await api.mossDownload(key)).jobs); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const cancelDownload = async () => {
    try { setJobs((await api.mossCancelDownload()).jobs); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  /* ComfyUI 运行时：没装时是第一步（src/local-image-runtime.mjs），装完这一块就不再出现 */
  const [runtime, setRuntime] = React.useState<MossRuntimeState | null>(null);
  const readRuntime = React.useCallback(async () => {
    try { setRuntime(await api.mossRuntime()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  React.useEffect(() => { void readRuntime(); }, [readRuntime]);
  const runtimeJob = runtime?.job ?? null;
  const runtimeBusy = runtimeJob?.phase === 'downloading' || runtimeJob?.phase === 'verifying' || runtimeJob?.phase === 'extracting';
  React.useEffect(() => {
    if (!runtimeBusy) return;
    const timer = window.setTimeout(() => void readRuntime(), 1000);
    return () => window.clearTimeout(timer);
  }, [runtimeBusy, runtimeJob, readRuntime]);
  /* 装好之后状态里就有 ComfyUI 路径了：再读一次 moss 状态，让整行变过来 */
  React.useEffect(() => { if (runtimeJob?.phase === 'done') void read(); }, [runtimeJob?.phase, read]);
  const install = async () => {
    setProblem(null);
    try { setRuntime(await api.mossRuntimeInstall()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const stopInstall = async () => {
    try { setRuntime(await api.mossRuntimeCancel()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };

  /* 运行时的 Python 依赖（onnxruntime-gpu 等）：缺就点一下装；国内镜像优先，随包 wheel 兜底
     （src/local-python-deps.mjs）。装的时候每秒读一次，pip 的最后一行也显示出来 */
  const [deps, setDeps] = React.useState<MossDepsState | null>(null);
  const readDeps = React.useCallback(async () => {
    try { setDeps(await api.mossDeps()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  }, []);
  const depsJob: MossDepsJob | null = deps?.job ?? null;
  React.useEffect(() => { if (status?.configured) void readDeps(); }, [status?.configured, readDeps]);
  React.useEffect(() => {
    if (depsJob?.state !== 'running') return;
    const timer = window.setTimeout(() => void readDeps(), 1000);
    return () => window.clearTimeout(timer);
  }, [depsJob, readDeps]);
  const installDependency = async (id: string) => {
    setProblem(null);
    try { setDeps(await api.mossDepsInstall(id)); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const stopDepInstall = async () => {
    try { setDeps(await api.mossDepsCancel()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const start = async () => {
    setBusy('start'); setProblem(null);
    try { setStatus(await api.mossStart()); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const stop = async () => {
    setBusy('stop'); setProblem(null);
    try { setStatus((await api.mossStop()).status); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const choose = async (what: 'folder' | 'weights') => {
    const title = what === 'folder' ? t('settings.local.moss.pickComfy') : t('settings.local.moss.pickWeights');
    const at = what === 'folder' ? status?.folder || undefined : status?.weightsRoot || undefined;
    const path = await api.pickFolder(title, at).catch(() => null);
    if (!path) return;
    setBusy(what); setProblem(null);
    try { setStatus(what === 'folder' ? await api.mossFolder(path) : await api.mossWeights(path)); }
    catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  /* 端口：在卡片里直接改，写进偏好；自己起的 ComfyUI 会重启，下次出图用新端口 */
  const [portOpen, setPortOpen] = React.useState(false);
  const [portDraft, setPortDraft] = React.useState('');
  const savePort = async () => {
    const port = Number(portDraft);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) { setProblem(t('settings.local.moss.portBad')); return; }
    setBusy('port'); setProblem(null);
    try { setStatus((await api.mossPort(port)).status); setPortOpen(false); }
    catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const state = !status ? 'unknown' : problem || status.error ? 'failed'
    : !status.configured ? 'missing'
      : status.ready ? 'ready' : status.loading ? 'loading' : 'stopped';
  const text = state === 'unknown' ? '…'
    : state === 'failed' ? t('settings.local.breeze.state.failed')
      : state === 'missing' ? t('settings.local.moss.missing')
        : state === 'ready' ? t('settings.local.moss.ready')
          : state === 'loading' ? t('settings.local.moss.loading')
            : t('settings.local.moss.stopped');
  const tone = state === 'ready' ? 'bg-[var(--ok)]' : state === 'loading' ? 'bg-[var(--accent)]'
    : state === 'stopped' ? 'border border-[var(--text-faint)]' : state === 'unknown' ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--err)]';
  /* 显存预留这一行的说明按优先级取一句：环境变量在管 > 引擎是别人起的 > 值无效 > 常规说明 */
  const reserveLine = status?.vramReserve?.source === 'env'
    ? t('settings.local.moss.reserveVramEnv').replace('{gb}', String(status.vramReserve.gb ?? ''))
    : status?.running && status.engineOurs === false ? t('settings.local.moss.reserveVramExternal')
      : status?.vramReserve?.envRaw && !status.vramReserve.envValid ? t('settings.local.moss.reserveVramEnvBad')
        : t('settings.local.moss.reserveVramHint');
  return (
    <div className="-mx-2 flex flex-wrap items-start gap-3 rounded-[8px] px-2 py-3">
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[15px] font-medium text-[var(--text)]">{t('settings.local.moss.name')}</span>
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
            <span className={`h-2 w-2 rounded-full ${tone}`} />{text}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-[var(--text-faint)]">
          <span className="min-w-0 truncate">{t('settings.local.moss.comfy')}：{status?.folder || '—'}</span>
          <span className="min-w-0 truncate">{t('settings.local.moss.weights')}：{status?.weightsRoot || '—'}</span>
          {status ? (
            portOpen ? (
              <span className="flex shrink-0 items-center gap-1">
                <input type="number" min={1024} max={65535} value={portDraft} autoFocus aria-label={t('settings.local.moss.portChange')}
                  onChange={(e) => setPortDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void savePort(); if (e.key === 'Escape') setPortOpen(false); }}
                  className="w-[70px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-0.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
                <button type="button" onClick={() => void savePort()} disabled={busy !== null}
                  className="shrink-0 text-[var(--text-muted)] transition hover:text-[var(--text)]">{t('settings.local.moss.portSave')}</button>
              </span>
            ) : (
              <span className="flex shrink-0 items-center gap-2">
                <span>{t('settings.local.breeze.port').replace('{port}', String(status.port))}</span>
                <button type="button" onClick={() => { setPortDraft(String(status.port)); setPortOpen(true); }} disabled={busy !== null}
                  className="text-[var(--text-muted)] transition hover:text-[var(--text)]">{t('settings.local.moss.portChange')}</button>
              </span>
            )
          ) : null}
        </div>
        {status ? (
          <div className="mt-1 flex flex-col gap-1 text-[12px] text-[var(--text-faint)]">
            {/* 第一步：运行时。没装时给一个按钮；装的时候只有进度，解压阶段不给取消 */}
            {status.configured ? null : (
              <div className="mb-1 flex flex-col gap-1 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2">
                <div className="text-[12px] text-[var(--text)]">{t('settings.local.moss.runtime.need')}</div>
                <div>{t('settings.local.moss.runtime.size').replace('{version}', status.runtime.version).replace('{download}', sizeText(status.runtime.bytes))}</div>
                <div className="min-w-0 truncate">{t('settings.local.moss.runtime.target').replace('{path}', status.runtime.target)}</div>
                {runtime?.sources?.length ? (
                  <div className="min-w-0 truncate">{t('settings.local.moss.runtime.lines').replace('{list}', runtime.sources.map((one) => one.label).join(' → '))}</div>
                ) : null}
                {runtimeBusy && runtimeJob ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {runtimeJob.phase === 'downloading' ? (
                      <>
                        <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${runtimeJob.pct}%` }} /></span>
                        <span className="shrink-0">{runtimeJob.pct}%</span>
                        <span className="min-w-0 truncate">{t('settings.local.downloaded').replace('{done}', sizeText(runtimeJob.got)).replace('{size}', sizeText(runtimeJob.total))}</span>
                        <button type="button" onClick={() => void stopInstall()} className="shrink-0 text-[var(--text-muted)] transition hover:text-[var(--text)]">{t('settings.local.moss.cancel')}</button>
                      </>
                    ) : (
                      <span className="shrink-0">{runtimeJob.phase === 'verifying' ? t('settings.local.moss.runtime.verifying') : t('settings.local.moss.runtime.extracting')}</span>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {runtimeJob?.phase === 'failed' || runtimeJob?.phase === 'cancelled' ? <span className="min-w-0 text-[var(--err)]">{runtimeJob.message}</span> : null}
                    <SettingsButton onClick={() => void install()} disabled={busy !== null}>
                      {runtimeJob?.phase === 'failed' || runtimeJob?.phase === 'cancelled' ? t('settings.local.moss.runtime.retry') : t('settings.local.moss.runtime.install')}
                    </SettingsButton>
                  </div>
                )}
              </div>
            )}
            {/* 三个权重横着排一行（放不下就整块换行）：竖排三行会把这一块拉得很长，和上面那几个勾选框也不齐 */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {([['dit', 'DiT'], ['clip', t('settings.local.moss.encoder')], ['vae', 'VAE']] as const).map(([key, label]) => {
              const ok = status.weights[key];
              const job = jobs.find((j) => j.key === key && j.state !== 'done');
              const running = job?.state === 'running' || job?.state === 'verifying';
              return (
                <div key={key} className="flex shrink-0 items-center gap-2">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ok ? 'bg-[var(--ok)]' : 'bg-[var(--err)]'}`} />
                  <span className="shrink-0">{label}</span>
                  {ok ? null : running && job ? (
                    <>
                      <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${job.pct}%` }} /></span>
                      <span className="shrink-0">{job.state === 'verifying' ? t('settings.local.moss.verifying') : `${job.pct}%`}</span>
                      <span className="min-w-0 truncate">{t('settings.local.downloaded').replace('{done}', sizeText(job.got)).replace('{size}', sizeText(job.total))}</span>
                      <button type="button" onClick={() => void cancelDownload()} className="shrink-0 text-[var(--text-muted)] transition hover:text-[var(--text)]">{t('settings.local.moss.cancel')}</button>
                    </>
                  ) : (
                    <>
                      {job?.error ? <span className="min-w-0 truncate text-[var(--err)]">{job.error}</span> : null}
                      <SettingsButton onClick={() => void download(key)} disabled={pending || busy !== null}>{t('settings.local.moss.download')}</SettingsButton>
                    </>
                  )}
                </div>
              );
            })}
            </div>
            {/* 运行依赖：装完运行时就该看到这一行；缺才给按钮，装的过程显示试到第几条线路 */}
            {deps ? (
              <div className="mt-1 flex flex-col gap-1 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2">
                <div className="text-[12px] text-[var(--text)]">{t('settings.local.moss.deps.title')}</div>
                {deps.deps.map((one: MossDep) => {
                  const runningDep = depsJob?.state === 'running' && depsJob.dep === one.id;
                  const cuda = one.providers.includes('CUDAExecutionProvider');
                  const dot = one.installed
                    ? (cuda ? 'h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ok)]' : 'h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]')
                    : 'h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--err)]';
                  return (
                    <div key={one.id} className="flex min-w-0 items-center gap-2">
                      <span className={dot} />
                      <span className="shrink-0">{one.label}</span>
                      {runningDep ? (
                        <>
                          <span className="min-w-0 truncate">{t('settings.local.moss.deps.running')
                            .replace('{n}', String(depsJob?.attempt ?? 0))
                            .replace('{total}', String(depsJob?.attempts ?? 0))
                            .replace('{mirror}', depsJob?.mirror ?? '')}</span>
                          <button type="button" onClick={() => void stopDepInstall()} className="shrink-0 text-[var(--text-muted)] transition hover:text-[var(--text)]">{t('settings.local.moss.cancel')}</button>
                        </>
                      ) : one.installed ? (
                        <span className="min-w-0 truncate">{cuda
                          ? t('settings.local.moss.deps.installed').replace('{version}', one.version ?? '?')
                          : t('settings.local.moss.deps.installedNoCuda').replace('{version}', one.version ?? '?')}</span>
                      ) : (
                        <SettingsButton onClick={() => void installDependency(one.id)} disabled={busy !== null}>{t('settings.local.moss.deps.install')}</SettingsButton>
                      )}
                    </div>
                  );
                })}
                <div className="text-[12px] text-[var(--text-faint)]">{t('settings.local.moss.deps.lines').replace('{list}', deps.mirrors.map((m) => m.label).join(' → '))}</div>
                {deps.wheels.count ? <div className="text-[12px] text-[var(--text-faint)]">{t('settings.local.moss.deps.wheels').replace('{n}', String(deps.wheels.count))}</div> : null}
                {depsJob?.state === 'failed' || depsJob?.state === 'cancelled' ? <div className="min-w-0 truncate text-[var(--err)]">{depsJob?.message}</div> : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {warm ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-faint)]">
            <label className="flex items-center gap-1.5" title={t('settings.local.moss.keepWarmHint')}>
              <input type="checkbox" checked={warm.keep} onChange={(e) => void saveWarm({ releaseAfterJob: e.target.checked ? 'idle' : 'always' })} />
              <span>{t('settings.local.moss.keepWarm')}</span>
            </label>
            <label className="flex items-center gap-1.5">
              <span>{t('settings.local.moss.idleRelease')}</span>
              <select value={String(warm.idleMs)} onChange={(e) => void saveWarm({ mossIdleReleaseMs: Number(e.target.value) })}
                disabled={!warm.keep}
                className="rounded-[6px] bg-[var(--bg-field)] px-1.5 py-0.5 text-[12px] text-[var(--text)]">
                {[0, 5, 10, 15, 30, 60].map((m) => (
                  <option key={m} value={String(m * 60 * 1000)}>
                    {m === 0 ? t('settings.local.moss.idleNever') : t('settings.local.moss.idleMinutes').replace('{n}', String(m))}
                  </option>
                ))}
              </select>
            </label>
            <SettingsButton variant="quiet" onClick={() => void release()} disabled={busy !== null || !status?.running}>
              {t('settings.local.moss.releaseNow')}
            </SettingsButton>
          </div>
        ) : null}
        {stayLaunched !== null ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-faint)]">
            <label className="flex items-center gap-1.5" title={t('settings.local.moss.stayHint')}>
              <input type="checkbox" checked={stayLaunched} onChange={(e) => void saveStayLaunched(e.target.checked)} />
              <span>{t('settings.local.moss.stay')}</span>
            </label>
          </div>
        ) : null}
        {reserve !== null ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-faint)]">
            <label className="flex items-center gap-1.5" title={t('settings.local.moss.reserveVramHint')}>
              <input type="checkbox" checked={status?.vramReserve?.source === 'env' ? true : reserve}
                disabled={status?.vramReserve?.source === 'env'}
                onChange={(e) => void saveReserve(e.target.checked)} />
              <span>{t('settings.local.moss.reserveVram')}</span>
            </label>
            <span className="min-w-0">{reserveLine}</span>
            {/* 保存成功就给回执（B-19）：引擎在跑时说明「下次启动生效」，没在跑就只说已保存——
                原来的 `reserveSaved && status?.running` 在状态还没读回来时不显示任何回执 */}
            {reserveSaved ? <span className="min-w-0">{status?.running ? t('settings.local.moss.reserveVramSaved') : t('settings.local.moss.reserveVramSavedShort')}</span> : null}
          </div>
        ) : null}
        <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">{problem ?? status?.message ?? '…'}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('settings.local.moss.license')}</div>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pt-1">
        <SettingsButton onClick={() => void choose('folder')} disabled={busy !== null}>{t('settings.local.moss.comfy')}</SettingsButton>
        <SettingsButton onClick={() => void choose('weights')} disabled={busy !== null}>{t('settings.local.moss.weights')}</SettingsButton>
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
  /* 一键卸载显存：请求中禁用，回执列出已卸/仍占用与当前空闲显存 */
  const [releaseState, setReleaseState] = React.useState<{ busy: boolean; text: string | null }>({ busy: false, text: null });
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

  const releaseAll = async () => {
    setReleaseState({ busy: true, text: null });
    try {
      const r = await api.releaseAllVram();
      const busyOnes = r.engines.filter((e) => !e.released);
      const freeGb = r.snapshot ? Math.round(r.snapshot.freeVramMb / 1024) : 0;
      const done = t('settings.local.releaseAllDone')
        .replace('{n}', String(r.engines.length - busyOnes.length))
        .replace('{gb}', String(freeGb));
      setReleaseState({
        busy: false,
        text: busyOnes.length
          ? `${done} · ${t('settings.local.releaseAllBusy').replace('{names}', busyOnes.map((b) => b.engine).join(', '))}`
          : done,
      });
    } catch (e) {
      setReleaseState({ busy: false, text: t('settings.local.releaseAllFail').replace('{reason}', e instanceof Error && e.message ? e.message : String(e)) });
    }
  };

  const installed = models.filter((m) => m.installed).length;
  return (
    <Card label={t('settings.local.name')} onClose={onClose}>
      <div className="flex items-start gap-4 pr-8">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-[var(--bg-field)] text-[var(--text)]"><Cpu size={24} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text)]">{t('settings.local.name')}</h2>
          <div className="mt-1 text-[13px] text-[var(--text-faint)]">
            {t('settings.local.tagline')}{installed ? ` · ${t('settings.local.count').replace('{n}', String(installed))}` : ''}
          </div>
        </div>
      </div>
      <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-muted)]">{t('settings.local.intro')}</p>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[8px] border border-[var(--border)] px-4 py-3">
        <SettingsButton variant="quiet" onClick={() => void releaseAll()} disabled={releaseState.busy}>
          {releaseState.busy ? '…' : t('settings.local.releaseAll')}
        </SettingsButton>
        <span className="text-[13px] text-[var(--text-faint)]">{t('settings.local.releaseAllHint')}</span>
        {releaseState.text ? <span className="min-w-0 text-[13px] text-[var(--text-muted)]">{releaseState.text}</span> : null}
      </div>

      <LibraryImport onRefresh={async () => { await Promise.all([folders.refreshAll(), hook.refresh(), providers.reload()]); }} />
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

      {/* 图片这一档没有资料库里的下载条目：MOSS-Image 是这台机器上的 ComfyUI 与用户自己的权重，
          所以这一档始终显示，入口就是下面那一行。音乐同理：ACE Music V1 Flash 不在资料库清单里（权重不是从这里下的），
          音乐这一档的本机服务那一行就是它在设置里的入口，所以也始终显示。 */}
      {LOCAL_KINDS.filter((kind) => kind === 'image' || kind === 'music' || models.some((m) => m.kind === kind)).map((kind) => {
        const Icon = KIND_ICON[kind];
        return (
          <section key={kind}>
            <h3 className="mb-1 mt-7 flex items-center gap-2 text-[13px] font-medium text-[var(--text-faint)]"><Icon size={14} strokeWidth={1.75} />{t(`settings.local.kinds.${kind}`)}</h3>
            {/* MOSS-Image is a ComfyUI beside Studio, not a library download: its own row, above the others of its kind */}
            {kind === 'image' ? <div className="border-y border-[var(--border)]"><MossRow /></div> : null}
            <div className="flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {/* ACE Music V1 Flash 不在资料库的可下载清单里（它是本机服务，见下面的 AceMusicRow）：服务端把它放进
                  /api/local-models 是为了让音乐工作台的下拉能选到它，这里不再重复成一条可下载的模型行。 */}
              {models.filter((m) => m.kind === kind && m.id !== 'moss_image_int8' && m.id !== 'ace-music-v1-flash' && !(kind === 'tts' && m.id === 'breeze_tts_2')).map((m) => (
                <div key={m.id} role="button" tabIndex={0} onClick={() => setOpened(m.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpened(m.id); }}
                  className="-mx-2 flex cursor-pointer items-center gap-3 rounded-[8px] px-2 py-3 outline-none transition hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]">
                  <div className="min-w-0 flex-1">
                    <div className={`truncate text-[15px] font-medium ${m.installed ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{m.name}</div>
                    <div className="mt-0.5 truncate text-[13px] text-[var(--text-faint)]">{m.by} · {sizeText(m.bytes)}{m.failed ? <span className="text-[var(--err)]"> · {t('settings.local.failed')}</span> : null}</div>
                  </div>
                  {!m.installed && !m.installing
                    ? m.external
                      /* its weights are looked for on this computer: there is nothing to download */
                      ? <span className="shrink-0 text-[13px] text-[var(--text-faint)]">{t('settings.local.noWeights')}</span>
                      : <SettingsButton onClick={(e) => { e.stopPropagation(); void hook.install(m.id); }}>{t('settings.local.install')}</SettingsButton>
                    : <Status model={m} />}
                  <ChevronRight size={16} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
                </div>
              ))}
              {/* Breeze TTS 2 是本机的 VoiceLab 服务：一行状态、目录、端口与启停，不是可下载的模型页 */}
              {kind === 'tts' ? <BreezeRow /> : null}
              {/* IndexTTS 2 同样是本机服务：一行状态、目录、端口与启停 */}
              {kind === 'tts' ? <IndexTtsRow /> : null}
              {/* Seed-VC v2 是本机的变声服务：一行状态、目录、端口与启停 */}
              {kind === 'tts' ? <SeedVcRow /> : null}
              {/* ACE Music V1 Flash 是本机的音乐服务：一行状态、目录、端口与启停（首次启动联网自举，见那一行） */}
              {kind === 'music' ? <AceMusicRow /> : null}
              {/* SheetSage2：复刻无谱歌的转谱器，目录用户自备（CC BY-NC 4.0 非商用，不内置分发） */}
              {kind === 'music' ? <SheetSage2Row /> : null}
            </div>
          </section>
        );
      })}
      {/* 视频不在 LOCAL_KINDS 里（那是资料库的下载分组）：Tela 是引擎、权重不从资料库下，所以单独一段，
          和上面「图片 / 音乐」两根服务行并列。 */}
      <section>
        <h3 className="mb-1 mt-7 flex items-center gap-2 text-[13px] font-medium text-[var(--text-faint)]"><Clapperboard size={14} strokeWidth={1.75} />{t('settings.local.tela.kind')}</h3>
        <div className="border-y border-[var(--border)]"><TelaRow /></div>
      </section>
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
      <button type="button" onClick={onBack} className="-ml-1 mb-4 flex w-fit items-center gap-1 rounded-[6px] px-1 py-0.5 text-[13px] text-[var(--text-muted)] transition hover:text-[var(--text)]">
        <ArrowLeft size={14} />{t('settings.local.name')}
      </button>
      <div className="flex items-start gap-4 pr-8">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-[var(--bg-field)] text-[var(--text)]"><Icon size={22} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text)]">{model.name}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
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
          {/* 自己放在盘上的权重（音效的 stable-audio、音乐的 ACE-Step）：开关与卸载都无处可写，如实说清楚 */}
          {model.installed && model.external ? <span className="text-[13px] text-[var(--text-faint)]">{t('settings.local.ownWeights')}</span>
            : model.installed ? <SettingsSwitch checked={model.on} onChange={(on) => void hook.turn(model.id, on)} label={t('settings.local.enabled')} />
              : model.installing ? null
                : model.external ? <span className="text-[13px] text-[var(--text-faint)]">{t('settings.local.noWeights')}</span>
                  : <SettingsButton variant="primary" onClick={() => void hook.install(model.id)}>{t(model.failed ? 'settings.local.retry' : 'settings.local.installSize').replace('{size}', sizeText(model.bytes))}</SettingsButton>}
        </div>
      </div>
      {model.installing ? (
        <div className="mt-5">
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(progressOf(model) * 100)}%` }} /></div>
          <p className="mt-1.5 text-[13px] text-[var(--text-faint)]">{t('settings.local.downloaded').replace('{done}', sizeText(model.installing.bytes)).replace('{size}', sizeText(model.bytes))}</p>
        </div>
      ) : null}
      <p className="mt-5 text-[15px] leading-relaxed text-[var(--text-muted)]">{t(`settings.local.about.${model.id}`)}</p>
      <div className="mt-6 flex flex-col divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {facts.map(([label, value]) => (
          <div key={label} className="flex items-start gap-3 py-3">
            <span className="w-[132px] shrink-0 text-[13px] text-[var(--text-faint)]">{label}</span>
            <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-[var(--text)]">{value}</span>
          </div>
        ))}
      </div>
      {model.installed ? (
        <div className="mt-5 flex items-center justify-between gap-3">
          {model.builtIn ? <p className="text-[13px] text-[var(--text-faint)]">{t('settings.local.builtIn')}</p>
            : model.external ? <p className="text-[13px] text-[var(--text-faint)]">{t('settings.local.ownWeights')}</p> : (
              <SettingsButton variant="quiet" className="-ml-3.5 !text-[var(--err)]" onClick={() => void hook.remove(model.id)}>{t('settings.local.remove')}</SettingsButton>
            )}
        </div>
      ) : null}
      {hook.problem ? <p className={settingsError}>{hook.problem}</p> : null}
    </>
  );
}
