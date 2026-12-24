/**
 * 导出队列面板（Deliver 页）：本项目在这台机器上的导出，进行中、已完成与失败的都在这里；
 * 查看进度、取消、打开/定位产物。失败的一项可以从这里按原设置重新发起。
 * 数据来源与顶栏 ExportTray 相同（studio/server/exports.mjs 的 /exports 与项目事件流），不改导出契约。
 */
import * as React from 'react';
import { Ban, Check, CircleAlert, FolderOpen, Play, Plus } from 'lucide-react';

import { projectEvents } from '@/api';
import { useT } from '@/i18n';
import {
  basenameOf, retryExport, cancelExport, controlExportQueue, formatBytes, jobIsActive, listExports, mergeExportJobs, openExport, revealExport, type ExportJob,
} from '@/lib/export-jobs';

const ROW = 'border-b border-[var(--border)] px-3 py-2.5 last:border-b-0';
const ACTION = 'rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

export function ExportQueuePanel({ projectId, onExport }: { projectId: string; onExport?: () => void }) {
  const t = useT();
  const [history, setJobs] = React.useState<ExportJob[]>([]);
  const jobs=history.filter(job=>!job.replacedBy);
  const [folder, setFolder] = React.useState<string | null>(null);
  const [asked, setAsked] = React.useState<Set<string>>(() => new Set());

  const merge = React.useCallback((incoming: readonly ExportJob[]) => {
    setJobs(prev => mergeExportJobs(prev,incoming));
  }, []);

  React.useEffect(() => {
    let live = true;
    void listExports(projectId).then((r) => {
      if (!live) return;
      setFolder(r.folder);
      merge(r.exports);
    }, () => {});
    const stop = projectEvents(projectId, (event) => {
      if (event.type === 'export' && event.job.project === projectId) merge([event.job]);
    });
    return () => { live = false; stop(); };
  }, [projectId, merge]);

  const cancel = (job: ExportJob) => {
    setAsked((s) => new Set(s).add(job.id));
    void cancelExport(projectId, job.id).catch(() => setAsked((s) => { const next = new Set(s); next.delete(job.id); return next; }));
  };
  const fileAction = (run: Promise<void>) => { void run.catch(() => {}); };

  const [retryError, setRetryError] = React.useState('');
  const retry = async (id:string) => {
    setAsked(s=>new Set(s).add(id));
    setRetryError('');
    try { merge([await retryExport(projectId,id)]); }
    catch(e) { setRetryError(e instanceof Error ? e.message : t('exportQueue.failed')); }
    finally { setAsked(s=>{const next=new Set(s);next.delete(id);return next;}); }
  };
  const [changing,setChanging]=React.useState(false);
  const active = jobs.filter(j=>j.project===projectId && jobIsActive(j));
  const waiting=active.filter(j=>j.status==='waiting');
  const paused=waiting.some(j=>j.paused);
  const pausing=active.some(j=>j.pausing);
  const interrupted=jobs.filter(j=>j.project===projectId && j.status==='failed' && j.error==='EXPORT_INTERRUPTED');
  const changeQueue=async (action:Parameters<typeof controlExportQueue>[1])=>{
    setChanging(true);
    setRetryError('');
    try { merge(await controlExportQueue(projectId,action)); }
    catch (e) {setRetryError(e instanceof Error ? e.message : t('exportQueue.failed'));}
    finally {setChanging(false);}
  };
  return (
    <div className="flex h-full min-h-0 flex-col" data-export-queue-panel="">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
        <span className="text-[12.5px] font-medium">{t('exportQueue.title')}</span>
        <span className="text-[11px] text-[var(--text-faint)]">
          {paused ? t('exportQueue.paused') : active.length ? t('exportQueue.running').replace('{n}', String(active.length)) : t('exportQueue.idle')}
        </span>
        <span className="min-w-0 flex-1" />
        {onExport ? (
          <button type="button" onClick={onExport} className="flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <Plus size={12} />{t('exportQueue.newExport')}
          </button>
        ) : null}
      </div>
      {(waiting.length>0 || interrupted.length>1) && <div className="flex flex-wrap gap-2 border-b border-[var(--border)] px-2 text-xs">
        {waiting.length>0 && <button type="button" className={ACTION} disabled={changing||pausing} onClick={()=>void changeQueue({pauseWaiting:!paused})}>
          {t(paused?'exportQueue.resumeWaiting':'exportQueue.pauseWaiting')} ({waiting.length})
        </button>}
        {interrupted.length>1 && <button type="button" className={ACTION} disabled={changing}
          onClick={()=>void changeQueue({retryInterrupted:interrupted.slice(-2400).map(job=>job.id)})}>
          {t('exportQueue.retryInterrupted')} ({Math.min(2400,interrupted.length)})
        </button>}
      </div>}
      {retryError && <p role="alert" className="px-3 text-xs text-[var(--err)]">{retryError}</p>}
      {jobs.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {jobs.map((job) => {
            const pct = Math.round((job.progress ?? 0) * 100);
            const stopping = jobIsActive(job) && (job.cancelling || asked.has(job.id));
            return (
              <li key={job.id} className={ROW}>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{job.label || job.kind}</span>
                  {job.canPause && job.phase==='rendering' && !stopping && !job.pausing &&
                    <button type="button" className={ACTION+' text-[11px]'} disabled={changing}
                      onClick={()=>void changeQueue({pauseRender:job.id})}>{t('exportQueue.pauseRender')}</button>}
                  {job.pausing ? <span className="text-xs">{t('exportQueue.pausing')}</span> : jobIsActive(job) ? (
                    <button type="button" disabled={stopping} onClick={() => cancel(job)}
                      className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition enabled:hover:bg-[var(--bg-hover)] enabled:hover:text-[var(--err)] disabled:opacity-50">
                      {stopping ? t('exportQueue.stopping') : t('exportQueue.cancel')}
                    </button>
                  ) : job.status === 'done' && job.outputs[0] ? (
                    <span className="flex shrink-0 items-center gap-0.5">
                      <button type="button" title={t('exportQueue.open')} aria-label={t('exportQueue.open')} className={ACTION} onClick={() => fileAction(openExport(projectId, job.id))}><Play size={12.5} /></button>
                      <button type="button" title={t('exportQueue.reveal')} aria-label={t('exportQueue.reveal')} className={ACTION} onClick={() => fileAction(revealExport(projectId, job.id))}><FolderOpen size={12.5} /></button>
                    </span>
                  ) : job.status === 'failed' ? (
                    <button type="button" disabled={asked.has(job.id)} onClick={()=>void retry(job.id)} className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                      {t('exportQueue.retry')}
                    </button>
                  ) : null}
                </div>
                {jobIsActive(job) && !stopping ? (
                  <div className="mt-1.5">
                    <div className="h-[3px] overflow-hidden rounded-full bg-[var(--bg-field)]">
                      <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-[10.5px] tabular-nums text-[var(--text-faint)]">
                      <span className="min-w-0 flex-1 truncate">{job.paused ? t('exportQueue.paused') : job.phase ? t(`exportTray.phase.${job.phase}`) : ''}</span>
                      <span className="shrink-0">{pct}%</span>
                    </p>
                  </div>
                ) : job.status === 'done' ? (
                  <p className="mt-0.5 truncate text-[10.5px] text-[var(--text-faint)]" title={job.outputs.join('\n')}>
                    {[job.outputs.length === 1 ? basenameOf(job.outputs[0]!) : t('exportQueue.files').replace('{n}', String(job.outputs.length)),
                      job.bytes ? formatBytes(job.bytes) : ''].filter(Boolean).join(' · ')}
                  </p>
                ) : job.status === 'failed' ? (
                  <p className="mt-0.5 line-clamp-3 break-words text-[10.5px] leading-snug text-[var(--err)]">{job.error==='EXPORT_INTERRUPTED' ? t('exportQueue.interrupted') : job.error || t('exportQueue.failed')}</p>
                ) : (
                  <p className="mt-0.5 flex items-center gap-1 text-[10.5px] text-[var(--text-faint)]">
                    {job.status === 'cancelled' ? <Ban size={11} /> : <Check size={11} className="text-[var(--ok)]" />}
                    {job.status === 'cancelled' ? t('exportQueue.cancelled') : t('exportQueue.queued')}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="grid min-h-0 flex-1 place-items-center px-4 text-center">
          <p className="max-w-[240px] text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('exportQueue.empty')}</p>
        </div>
      )}
      {folder ? (
        <div className="flex shrink-0 items-center gap-1 border-t border-[var(--border)] px-3 py-1.5 text-[10.5px] text-[var(--text-faint)]">
          <CircleAlert size={11} className="opacity-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={folder}>{folder}</span>
        </div>
      ) : null}
    </div>
  );
}
