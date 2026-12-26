/**
 * The chart clip's editor: its data table, its words and numbers, its look, its animation — the inspector shows it
 * when a chart clip is picked. Everything here writes the clip's `data-chart` attrs through `onChange` (the
 * inspector turns that into one film.html edit, undoable like any other). A chart fixed into a compound or a
 * snapshot (`editable: false`) shows itself and says it takes no changes (§8.3).
 */
import type { ChartSpec } from '@/lib/chart/types';
import { Section } from '../../inspector-fields';
import { ChartDataTable } from './ChartDataTable';
import { ChartConfigPanel } from './ChartConfigPanel';
import { ChartStylePanel } from './ChartStylePanel';
import { ChartAnimationPanel } from './ChartAnimationPanel';
import { ChartStage } from './ChartStage';
import { useT } from '@/i18n';

export function ChartEditorPanel({ spec, problems, editable, onChange }: {
  spec: ChartSpec;
  /** What the reading of the clip's attrs said (a broken JSON, an out-of-range field): shown, not hidden. */
  problems: readonly string[];
  editable: boolean;
  onChange: (next: ChartSpec) => void;
}) {
  const t = useT();
  return (
    <>
      <Section id="chart-stage" title={t('chart.panel.preview')}>
        <ChartStage spec={spec} editable={editable} />
      </Section>
      {!editable ? (
        <div className="mx-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
          {t('chart.panel.fixed')}
        </div>
      ) : null}
      {problems.length ? (
        <div className="mx-3 flex flex-col gap-0.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
          <span className="font-medium text-[var(--text)]">{t('chart.panel.problems')}</span>
          {problems.slice(0, 6).map((p, i) => <span key={i} className="min-w-0 break-words opacity-80">{p}</span>)}
        </div>
      ) : null}
      <Section id="chart-data" title={t('chart.panel.data')}>
        <ChartDataTable spec={spec} disabled={!editable} onChange={onChange} />
      </Section>
      <Section id="chart-config" title={t('chart.panel.config')} closedByDefault>
        <ChartConfigPanel spec={spec} disabled={!editable} onChange={onChange} />
      </Section>
      <Section id="chart-style" title={t('chart.panel.style')} closedByDefault>
        <ChartStylePanel spec={spec} disabled={!editable} onChange={onChange} />
      </Section>
      <Section id="chart-anim" title={t('chart.panel.animation')} closedByDefault>
        <ChartAnimationPanel spec={spec} disabled={!editable} onChange={onChange} />
      </Section>
    </>
  );
}
