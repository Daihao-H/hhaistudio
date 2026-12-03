/**
 * 设置 › 性能 › 生成实测：这台电脑上最近几次生成，实际花了多久。
 *
 * 数据是服务端本来就有的（/api/local-image/metrics，api.mossMetrics()）—— 之前只有接口，界面上无处可看。
 * 三件事在这里说清楚：
 *  - 出图与视频**分行**：一次视频的耗时不能混进出图里比。
 *  - **冷启动拆成两段**：进程冷启动与「把权重搬进显存」不是一回事，后者常常是大头（实测 12 GB 卡上约 95 秒）。
 *  - **命中缓存的那次不算生成**：它写明「命中缓存，未重新生成」，不显示成「30 毫秒极速生成」。
 *
 * 算式在 ./gen-metrics.ts（纯函数，有单测）：服务端还没给的新字段（kind / seed / prompt / processCold /
 * modelCold / modelLoadMs / cacheHit）一律缺省显示，不猜、不用旧字段凑 —— 旧版服务端的记录只给得出
 * cold 与四段耗时。
 */
import React from 'react';
import { RefreshCw } from 'lucide-react';
import { api, type MossMetrics } from '@/api';
import { useT } from '@/i18n';
import { SettingsButton, SettingsGroup, SettingsItem } from './ui';
import { cacheHitOf, coldOf, doneOf, kindOf, msFormat, overviewOf, runNumbers, type Run } from '@/lib/gen-metrics.ts';

export function GenMetricsSection() {
  const t = useT();
  const [metrics, setMetrics] = React.useState<MossMetrics | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState('');

  const load = React.useCallback(async () => {
    setBusy(true);
    try {
      setMetrics(await api.mossMetrics());
      setProblem('');
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  const runs = metrics?.runs ?? [];
  const images = runs.filter((one) => kindOf(one) === 'image');
  const videos = runs.filter((one) => kindOf(one) === 'video');
  /* 这版后端给全了没有：只看**最近一条**（runs[0]）——runs 不持久化、最多 50 条，用 every 会被旧记录
     拖成「这版没有新字段」（契约 §6.3）。`null` / `''` 都算给了，只有键不存在（undefined）才是旧服务端。 */
  const latest = runs[0];
  const missing = latest !== undefined && (
    latest.kind === undefined
    || latest.seed === undefined
    || latest.durations?.modelLoadMs === undefined
  );

  const table = (list: Run[]) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-[12.5px]">
        <thead>
          <tr className="text-left text-[var(--text-faint)]">
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.when')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.size')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.steps')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.tier')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.cold')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.modelLoad')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.sampling')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.total')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.perStep')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.perMpx')}</th>
            <th className="py-1.5 pr-3 font-normal">{t('settings.performance.metrics.seed')}</th>
            <th className="py-1.5 font-normal">{t('settings.performance.metrics.prompt')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((run) => {
            const n = runNumbers(run);
            const hit = cacheHitOf(run);
            const done = doneOf(run);
            const cold = coldOf(run);
            /* 秒/步与百万像素/秒只对出图有意义：视频的一次采样是整段片子，按步数摊出来是另一个量纲 */
            const image = kindOf(run) === 'image';
            return (
              <tr key={run.taskId || `${run.endedAt}`} className="border-t border-[var(--border)] align-top">
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{new Date(run.endedAt).toLocaleTimeString()}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{run.size ? `${run.size.width}×${run.size.height}` : '—'}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{run.steps ?? '—'}</td>
                <td className="py-2 pr-3 text-[var(--text-muted)]">{run.tier ? run.tier : '—'}</td>
                <td className="py-2 pr-3 text-[var(--text-muted)]">{cold === null ? '—' : cold ? t('settings.performance.metrics.coldStart') : t('settings.performance.metrics.warm')}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">
                  {n.coldPart === null ? '—' : msFormat(n.coldPart)}
                  {n.share !== null ? <span className="ml-1 text-[var(--text-faint)]">{n.share}%</span> : null}
                  {n.load === null && n.startup !== null ? <span className="ml-1 text-[var(--text-faint)]">{t('settings.performance.metrics.processOnly')}</span> : null}
                </td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{n.sampling === null ? '—' : msFormat(n.sampling)}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{hit || !done ? '—' : msFormat(n.total)}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{hit || !done || !image || n.secondsPerStep === null ? '—' : `${n.secondsPerStep.toFixed(2)} s`}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">{hit || !done || !image || n.perMpx === null ? '—' : n.perMpx.toFixed(3)}</td>
                <td className="py-2 pr-3 tabular-nums text-[var(--text-muted)]">
                  {run.seed === undefined || run.seed === null ? '—' : String(run.seed)}
                </td>
                <td className="py-2 text-[var(--text-muted)]">
                  {hit ? <span className="text-[var(--ok)]">{t('settings.performance.metrics.cacheHit')}</span>
                    : !done ? <span className="text-[var(--warn)]">{run.state}</span>
                      : (run.prompt ?? '—')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  /* 一眼看懂：这台机器上一次冷启动多久、热跑多久、每步多少秒（命中缓存的那次不算） */
  const overview = (list: Run[]) => {
    const o = overviewOf(list);
    const item = (label: string, value: string) => (
      <span key={label}>
        <span className="text-[var(--text-faint)]">{label}</span> {value}
      </span>
    );
    return (
      <div className="mb-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[12.5px] text-[var(--text-muted)]">
        {item(t('settings.performance.metrics.lastCold'), o.cold ? msFormat(o.cold.total) : '—')}
        {o.cold && o.cold.load !== null ? item(t('settings.performance.metrics.modelLoad'), msFormat(o.cold.load)) : null}
        {item(t('settings.performance.metrics.lastWarm'), o.warm ? msFormat(o.warm.total) : '—')}
        {item(t('settings.performance.metrics.perStep'), o.step === null ? '—' : `${o.step.toFixed(2)} s`)}
      </div>
    );
  };

  return (
    <SettingsGroup title={t('settings.performance.metrics.title')}>
      <SettingsItem
        title={t('settings.performance.metrics.summary')}
        description={t('settings.performance.metrics.intro')}
        control={(
          <SettingsButton onClick={() => void load()} disabled={busy}>
            <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
            {busy ? t('settings.performance.metrics.loading') : t('settings.performance.metrics.refresh')}
          </SettingsButton>
        )}
      >
        {problem ? <p role="alert" className="text-[13px] text-[var(--err)]">{problem}</p> : null}
        {!problem && !runs.length ? (
          <p className="text-[13px] text-[var(--text-muted)]">{t('settings.performance.metrics.empty')}</p>
        ) : null}
        {missing ? <p className="mb-2 text-[12.5px] text-[var(--text-faint)]">{t('settings.performance.metrics.pending')}</p> : null}
        {images.length ? (
          <div className="mb-4">
            <div className="mb-1.5 text-[13px] font-medium text-[var(--text)]">{t('settings.performance.metrics.image')}</div>
            {overview(images)}
            {table(images)}
          </div>
        ) : null}
        {videos.length ? (
          <div>
            <div className="mb-1.5 text-[13px] font-medium text-[var(--text)]">{t('settings.performance.metrics.video')}</div>
            {overview(videos)}
            {table(videos)}
            <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">{t('settings.performance.metrics.videoNote')}</p>
          </div>
        ) : null}
        <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('settings.performance.metrics.modelLoadHint')}</p>
      </SettingsItem>
    </SettingsGroup>
  );
}
