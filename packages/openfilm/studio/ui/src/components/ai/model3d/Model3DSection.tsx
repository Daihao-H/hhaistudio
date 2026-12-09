/**
 * AI 功能页里的「3D 建模」：两个页签（图片生 3D / 自动绑骨）、引擎状态、任务轮询。
 * 任务与进度放在 module 级 store（lib/model3d-store），所以切页签、切项目、最小化再回来都还在。
 */
import React from 'react';
import { Box, ChevronLeft, Loader2, Play, Power } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { useModel3D, type Model3DTab } from '@/lib/model3d-store';
import { ImageTo3DPanel } from './ImageTo3DPanel';
import { AutoRigPanel } from './AutoRigPanel';

export function Model3DSection({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const t = useT();
  const tab = useModel3D((state) => state.tab);
  const engine = useModel3D((state) => state.engine);
  const starting = useModel3D((state) => state.starting);
  const meshTask = useModel3D((state) => state.meshTask);
  const rigTask = useModel3D((state) => state.rigTask);
  const setTab = useModel3D((state) => state.setTab);
  const setEngine = useModel3D((state) => state.setEngine);
  const setMeshTask = useModel3D((state) => state.setMeshTask);
  const setRigTask = useModel3D((state) => state.setRigTask);
  const [startError, setStartError] = React.useState('');

  /* 引擎状态：挂载即探测，之后每 4 秒问一次（冷启动/被关掉都能自己发现） */
  React.useEffect(() => {
    let alive = true;
    let timer = 0;
    const ask = async () => {
      try {
        const status = await api.model3dStatus();
        if (!alive) return;
        setEngine(status.engine, status.starting);
      } catch {
        if (alive) setEngine('offline', false);
      }
      if (alive) timer = window.setTimeout(ask, 4000);
    };
    void ask();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [setEngine]);

  /* 跑着的任务：每秒问一次；页面离开就停，回来按 taskId 续上 */
  React.useEffect(() => {
    if (!meshTask || meshTask.state !== 'running') return undefined;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const next = await api.model3dTask(meshTask.id);
        if (!alive) return;
        setMeshTask(next);
        if (next.state === 'running') timer = window.setTimeout(tick, 1200);
      } catch {
        if (alive) timer = window.setTimeout(tick, 2500);
      }
    };
    timer = window.setTimeout(tick, 600);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [meshTask, setMeshTask]);

  React.useEffect(() => {
    if (!rigTask || rigTask.state !== 'running') return undefined;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const next = await api.model3dTask(rigTask.id);
        if (!alive) return;
        setRigTask(next);
        if (next.state === 'running') timer = window.setTimeout(tick, 1200);
      } catch {
        if (alive) timer = window.setTimeout(tick, 2500);
      }
    };
    timer = window.setTimeout(tick, 600);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [rigTask, setRigTask]);

  const start = async () => {
    setStartError('');
    try {
      const status = await api.model3dStart();
      setEngine(status.engine, status.starting);
    } catch (reason) {
      setStartError(reason instanceof Error ? reason.message : t('model3d.err.E_ENGINE'));
    }
  };

  const choose = (next: Model3DTab) => setTab(next);
  const ready = engine === 'ready';

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-model3d-section="">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <button
          type="button"
          onClick={onBack}
          data-model3d-back=""
          className="flex h-[22px] items-center gap-0.5 rounded-md px-1 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <ChevronLeft size={13} />
          {t('model3d.back')}
        </button>
        <span className="flex items-center gap-1 text-[12.5px] font-semibold text-[var(--text)]">
          <Box size={13} className="text-[var(--accent)]" />
          {t('model3d.title')}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-faint)]">{t('model3d.subtitle')}</span>
        <div className="flex items-center gap-1" role="tablist" data-model3d-tabs="">
          {(['image2mesh', 'autorig'] as const).map((one) => (
            <button
              key={one}
              type="button"
              role="tab"
              aria-selected={tab === one}
              data-model3d-tab={one}
              onClick={() => choose(one)}
              className={`h-[24px] rounded-md px-2 text-[11.5px] font-medium transition ${
                tab === one ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
              }`}
            >
              {t(`model3d.tab.${one}`)}
            </button>
          ))}
        </div>
        <span
          data-model3d-engine={engine}
          className={`flex h-[20px] items-center gap-1 rounded-full px-1.5 text-[10.5px] ${
            ready ? 'bg-[var(--bg-field)] text-[var(--text-muted)]' : 'bg-[var(--bg-field)] text-[var(--text-faint)]'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-[#22c55e]' : 'bg-[var(--err)]'}`} />
          {starting ? t('model3d.engine.starting') : ready ? t('model3d.engine.ready') : t('model3d.engine.offline')}
        </span>
      </div>

      {!ready ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-field)] px-3 py-1.5" data-model3d-engine-banner="">
          <Power size={12} className="text-[var(--text-muted)]" />
          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">
            {starting ? t('model3d.engine.startingHint') : t('model3d.engineOffline')}
          </span>
          {startError ? <span className="text-[11px] text-[var(--err)]">{startError}</span> : null}
          <button
            type="button"
            onClick={() => void start()}
            disabled={starting}
            data-model3d-engine-start=""
            className="flex h-[24px] items-center gap-1 rounded-md bg-[var(--primary)] px-2 text-[11.5px] font-semibold text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)] disabled:pointer-events-none disabled:opacity-60"
          >
            {starting ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
            {t('model3d.engine.start')}
          </button>
        </div>
      ) : null}

      {tab === 'image2mesh'
        ? <ImageTo3DPanel projectId={projectId} engineReady={ready} />
        : <AutoRigPanel projectId={projectId} engineReady={ready} />}
    </div>
  );
}
