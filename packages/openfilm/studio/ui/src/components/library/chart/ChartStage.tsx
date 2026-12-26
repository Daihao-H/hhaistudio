/**
 * The chart stage: the panel's picture of the clip, drawn as it stands when its animation is done — the same spec
 * the runtime page draws on the stage and in the export, at the editor's own scale. A fixed chart (a compound's
 * snapshot) draws the same way; it just takes no changes.
 */
import React from 'react';
import type { ChartSpec } from '@/lib/chart/types';
import { ChartStillPreview, ChartAnimationPreview } from './ChartPreview';
import { useT } from '@/i18n';

export function ChartStage({ spec, editable }: { spec: ChartSpec; editable: boolean }) {
  const t = useT();
  const [mode, setMode] = React.useState<'still' | 'run'>('still');
  React.useEffect(() => { setMode('still'); }, [spec.templateId, spec.kind]);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
        {(['still', 'run'] as const).map((one) => (
          <button
            key={one}
            type="button"
            onClick={() => setMode(one)}
            className={`h-6 rounded-[6px] px-2 text-[11px] font-medium transition ${mode === one ? 'bg-[var(--bg-picked)] text-[var(--accent)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}
          >
            {one === 'still' ? t('chart.stage.still') : t('chart.stage.run')}
          </button>
        ))}
        <span className="min-w-0 flex-1 truncate text-right text-[10px] text-[var(--text-muted)]">
          {t('chart.stage.kind').replace('{kind}', t(`chart.kind.${spec.kind}`))}
        </span>
      </div>
      {mode === 'still'
        ? <ChartStillPreview spec={spec} w={252} h={164} />
        : <ChartAnimationPreview spec={spec} w={252} h={164} />}
      {!editable ? <div className="text-[10px] text-[var(--text-muted)]">{t('chart.panel.fixedShort')}</div> : null}
    </div>
  );
}
