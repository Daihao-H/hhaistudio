/**
 * Settings › Performance：这台电脑能跑多快，Studio 该给它什么参数。硬件由 studio/server/hardware-probe.mjs 探测，
 * 档位与参数由 src/perf-profile.mjs 合成（不按显卡名写死）。这里只读写 prefs，真正的约束在服务端生效。
 */
import React from 'react';
import { RefreshCw, Cpu as CpuIcon } from 'lucide-react';
import { api, type PerformanceReport } from '@/api';
import { useT } from '@/i18n';
import { SettingsButton, SettingsGroup, SettingsItem, SettingsPage, SettingsSegmented, SettingsSwitch } from './ui';
import { GenMetricsSection } from './GenMetricsSection';

type Mode = 'auto' | 'speed' | 'balanced' | 'quality' | 'custom';

export function PerformanceSection() {
  const t = useT();
  const [report, setReport] = React.useState<PerformanceReport | null>(null);
  const [mode, setMode] = React.useState<Mode>('auto');
  const [manual, setManual] = React.useState<Record<string, number | boolean | string>>({});
  const [draft, setDraft] = React.useState({ width: 768, height: 768, steps: 28, cfg: 3 });
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState('');
  /* 预算偏紧时预览会自动降级；这是「仍允许自动降级」，false 表示用户已恢复原参数（src/preview-budget.mjs） */
  const [autoDegrade, setAutoDegrade] = React.useState(true);

  const load = React.useCallback(async (force = false) => {
    setBusy(true);
    setProblem('');
    try {
      const next = force ? await api.performanceDetect() : await api.performance();
      setReport(next);
      setDraft({ width: next.profile.image.width, height: next.profile.image.height, steps: next.profile.image.steps, cfg: next.profile.image.cfg });
      const prefs = await api.prefs();
      setMode((prefs.perfMode ?? 'auto') as Mode);
      setManual(prefs.perfManual ?? {});
      setAutoDegrade(prefs.previewAutoDegrade !== false);
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  React.useEffect(() => { void load(false); }, [load]);

  // Refresh just queue counts. Re-loading settings here would discard edits.
  React.useEffect(()=>{
    let active=true;
    let pending=false;
    const id=window.setInterval(async()=>{
      if (pending || document.hidden) return;
      pending=true;
      try {
        const {tasks}=await api.performance();
        if (active) setReport(previous=>previous ? {...previous,tasks} : previous);
      } catch { /* retain the last snapshot */ }
      finally {pending=false;}
    },3000);
    return ()=>{active=false;window.clearInterval(id);};
  },[]);

  const saveMode = async (next: Mode) => {
    setMode(next);
    try { await api.setPrefs({ perfMode: next }); await load(false); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  const patchManual = async (next: Record<string, number | boolean | string>) => {
    const merged = { ...manual, ...next };
    setManual(merged);
    try { await api.setPrefs({ perfManual: merged }); await load(false); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  /* 关掉自动降级 = 恢复原预览参数；再打开 = 重新允许预算把预览降到 540p + 1/2 分辨率 */
  const saveAutoDegrade = async (on: boolean) => {
    setAutoDegrade(on);
    try { await api.setPrefs({ previewAutoDegrade: on }); await load(false); }
    catch (e) { setProblem(e instanceof Error && e.message ? e.message : String(e)); }
  };
  /* 服务器给的原因按 key 换成当前语言；不认识的 key 原样显示（与上面 profile.reasons 的口径一致） */
  const reasonText = (one: { key: string; text: string }) => {
    if (one.key === 'preview.auto-degrade') return t('settings.performance.previewDegradeReason');
    if (one.key === 'preview.user-restored') return t('settings.performance.previewRestoredReason');
    return one.text;
  };
  /* 探测未识别项的内部字段名换成可读标签；不认识的归到「其他」，不把点号字段名直接给用户 */
  const unknownLabel = (code: string) => {
    if (code === 'backend') return t('settings.performance.unknownBackend');
    if (code.startsWith('modelDisk')) return t('settings.performance.unknownDisk');
    if (code.startsWith('gpu.vram')) return t('settings.performance.unknownVram');
    if (code.startsWith('gpu')) return t('settings.performance.unknownGpu');
    return t('settings.performance.unknownOther');
  };

  const hw = report?.hardware;
  const profile = report?.profile;
  const gb = (value: number | null | undefined, unit = 'GB') => (typeof value === 'number' ? `${Math.round(value * 10) / 10} ${unit}` : '—');

  return (
    <SettingsPage>
      <SettingsGroup title={t('settings.performance.hardware')}>
        {report?.tasks && <SettingsItem title={t('settings.performance.workQueue')}
          control={<span className="text-[13px] tabular-nums text-[var(--text-muted)]">
            {t('settings.performance.workCounts').replace('{running}',String(report.tasks.active.length)).replace('{waiting}',String(report.tasks.queued.length))}
          </span>} />}
        <SettingsItem
          mark={<CpuIcon size={17} strokeWidth={1.75} />}
          title={t('settings.performance.gpu')}
          description={hw?.gpu ? `${hw.gpu.name || '—'} · ${hw.gpu.vendor || '—'}` : t('settings.performance.gpuUnknown')}
          control={<span className="text-[13px] text-[var(--text-muted)]">{hw?.gpu ? gb(hw.gpu.totalVramGb) : '—'}</span>}
        />
        <SettingsItem
          title={t('settings.performance.vram')}
          control={<span className="text-[13px] text-[var(--text-muted)]">{hw?.gpu ? `${gb(hw.gpu.totalVramGb)} / ${gb(hw.gpu.freeVramGb)} free` : '—'}</span>}
        />
        <SettingsItem
          title={t('settings.performance.ram')}
          control={<span className="text-[13px] text-[var(--text-muted)]">{hw ? `${gb((hw.ram.totalMb ?? 0) / 1024)} / ${gb((hw.ram.freeMb ?? 0) / 1024)} free` : '—'}</span>}
        />
        <SettingsItem
          title={t('settings.performance.cpu')}
          control={<span className="text-[13px] text-[var(--text-muted)]">{hw ? `${hw.cpu.physicalCores ?? '—'} / ${hw.cpu.logicalCores ?? '—'}` : '—'}</span>}
        />
        <SettingsItem
          title={t('settings.performance.backend')}
          control={<span className="text-[13px] text-[var(--text-muted)]">{hw?.backend ?? '—'}</span>}
        />
        <SettingsItem
          title={t('settings.performance.disk')}
          description={hw?.modelDisk?.path}
          control={<span className="text-[13px] text-[var(--text-muted)]">{hw?.modelDisk ? `${hw.modelDisk.type} · ${gb(hw.modelDisk.freeGb)} free` : '—'}</span>}
        />
        {hw?.unknown?.length ? (
          <p className="pt-1 text-[13px] leading-relaxed text-[var(--text-faint)]">
            {t('settings.performance.unknown')}{hw.unknown.map(unknownLabel).join(', ')}
          </p>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title={t('settings.performance.profile')} footnote={problem || undefined}>
        <SettingsItem
          title={t('settings.performance.mode')}
          description={profile?.reasons?.length ? t('settings.performance.reasons') : undefined}
          control={(
            <SettingsSegmented<Mode>
              label={t('settings.performance.mode')}
              value={mode}
              onChange={(next) => void saveMode(next)}
              options={[
                { value: 'auto', label: t('settings.performance.auto') },
                { value: 'speed', label: t('settings.performance.speed') },
                { value: 'balanced', label: t('settings.performance.balanced') },
                { value: 'quality', label: t('settings.performance.quality') },
                { value: 'custom', label: t('settings.performance.custom') },
              ]}
            />
          )}
        />
        {profile ? (
          <>
            <SettingsItem
              title={t('settings.performance.image')}
              description={t('settings.performance.effective')}
              control={<span className="text-[13px] text-[var(--text-muted)]">{profile.image.width}×{profile.image.height} · {profile.image.steps} {t('settings.performance.steps')} · CFG {profile.image.cfg}</span>}
            />
            <SettingsItem
              title={t('settings.performance.vramMode')}
              control={<span className="text-[13px] text-[var(--text-muted)]">{profile.vramMode}</span>}
            />
            <SettingsItem
              title={t('settings.performance.workers')}
              control={<span className="text-[13px] text-[var(--text-muted)]">{profile.cpuWorkers}</span>}
            />
            <SettingsItem
              title={t('settings.performance.cache')}
              control={<span className="text-[13px] text-[var(--text-muted)]">{profile.ramCacheMb} MB</span>}
            />
            <SettingsItem
              title={t('settings.performance.hardwareVideo')}
              control={<SettingsSwitch checked={profile.hardwareVideo} label={t('settings.performance.hardwareVideo')} onChange={(next) => void patchManual({ hardwareVideo: next })} />}
            />
            <SettingsItem
              title={t('settings.performance.lowMemory')}
              control={<SettingsSwitch checked={profile.lowMemory} label={t('settings.performance.lowMemory')} onChange={(next) => void patchManual({ lowMemory: next })} />}
            />
          </>
        ) : null}
        {mode === 'custom' ? (
          <div className="flex flex-wrap items-end gap-3 py-4">
            {([['width', draft.width], ['height', draft.height], ['steps', draft.steps], ['cfg', draft.cfg]] as const).map(([key, value]) => (
              <label key={key} className="flex flex-col gap-1 text-[12px] text-[var(--text-faint)]">
                <span>{t(`settings.performance.${key}`)}</span>
                <input
                  type="number"
                  value={value}
                  onChange={(e) => setDraft((one) => ({ ...one, [key]: Number(e.target.value) }))}
                  className="h-8 w-24 rounded-[8px] bg-[var(--bg-field)] px-2 text-[13px] text-[var(--text)] outline-none"
                />
              </label>
            ))}
            <SettingsButton onClick={() => void patchManual({ ...draft })}>{t('settings.performance.save')}</SettingsButton>
          </div>
        ) : null}
        <div className="flex items-center justify-between py-4">
          <div className="min-w-0 flex-1 pr-4">
            {profile?.reasons?.length ? (
              <ul className="list-disc pl-4 text-[13px] leading-relaxed text-[var(--text-faint)]">
                {profile.reasons.map((one) => <li key={one.key}>{one.text}</li>)}
              </ul>
            ) : null}
          </div>
          <SettingsButton variant="quiet" onClick={() => void load(true)} disabled={busy}>
            <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
            {busy ? t('settings.performance.detecting') : t('settings.performance.redetect')}
          </SettingsButton>
        </div>
      </SettingsGroup>

      {/* 预览的性能预算（src/preview-budget.mjs）：偏紧时自动降级到 540p 代理 + 1/2 分辨率，效果全部保留；恢复入口在这里 */}
      {report?.preview?.overBudget ? (
        <SettingsGroup title={t('settings.performance.previewDegrade')}>
          <SettingsItem
            title={t('settings.performance.previewDegradeTitle')}
            description={report.preview.reasons.map(reasonText).join(' ')}
            control={(
              <span className="text-[13px] text-[var(--text-muted)]">
                {report.preview.degraded ? t('settings.performance.previewPlanDegraded') : t('settings.performance.previewPlanOriginal')}
              </span>
            )}
          />
          <div className="flex items-center justify-between py-4">
            <p className="min-w-0 flex-1 pr-4 text-[13px] leading-relaxed text-[var(--text-faint)]">
              {t('settings.performance.previewRestoreHint')}
            </p>
            <SettingsButton variant="quiet" onClick={() => void saveAutoDegrade(!autoDegrade)}>
              {autoDegrade ? t('settings.performance.previewRestore') : t('settings.performance.previewReenable')}
            </SettingsButton>
          </div>
        </SettingsGroup>
      ) : null}

      {/* 这台电脑上最近几次生成的实际耗时：出图与视频分列，冷启动与搬权重分开看 */}
      <GenMetricsSection />
    </SettingsPage>
  );
}
