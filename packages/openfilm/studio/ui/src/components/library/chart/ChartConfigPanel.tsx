/** The chart's words and numbers: its title, its axes, its legend, and how its values are read. */
import type { ChartSpec } from '@/lib/chart/types';
import { Row, SubLabel, NumField, Segmented, SelectField } from '../../inspector-fields';
import { useT } from '@/i18n';

const toggle = (v: boolean) => v ? '✓' : '';

export function ChartConfigPanel({ spec, onChange, disabled }: { spec: ChartSpec; onChange: (next: ChartSpec) => void; disabled?: boolean }) {
  const t = useT();
  const set = (over: Partial<ChartSpec>) => onChange({ ...spec, ...over });
  const hasAxes = spec.kind === 'bar' || spec.kind === 'bar-horizontal' || spec.kind === 'line';
  return (
    <div className="flex flex-col gap-2">
      <Row>
        <SubLabel>{t('chart.config.title')}</SubLabel>
        <input
          className="h-[26px] min-w-0 flex-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none"
          value={spec.title}
          disabled={disabled}
          onChange={(e) => set({ title: e.target.value })}
        />
      </Row>
      {hasAxes ? (
        <>
          <SubLabel>{t('chart.config.axes')}</SubLabel>
          <Row>
            <button
              type="button"
              disabled={disabled}
              onClick={() => set({ axes: { ...spec.axes, x: { ...spec.axes.x, visible: !spec.axes.x.visible } } })}
              className="h-[26px] flex-none rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text-muted)]"
              title={t('chart.config.showX')}
            >
              X {toggle(spec.axes.x.visible)}
            </button>
            <input
              className="h-[26px] min-w-0 flex-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none"
              placeholder={t('chart.config.xLabel')}
              value={spec.axes.x.label ?? ''}
              disabled={disabled}
              onChange={(e) => set({ axes: { ...spec.axes, x: { ...spec.axes.x, label: e.target.value } } })}
            />
          </Row>
          <Row>
            <button
              type="button"
              disabled={disabled}
              onClick={() => set({ axes: { ...spec.axes, y: { ...spec.axes.y, visible: !spec.axes.y.visible } } })}
              className="h-[26px] flex-none rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text-muted)]"
              title={t('chart.config.showY')}
            >
              Y {toggle(spec.axes.y.visible)}
            </button>
            <input
              className="h-[26px] min-w-0 flex-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none"
              placeholder={t('chart.config.yLabel')}
              value={spec.axes.y.label ?? ''}
              disabled={disabled}
              onChange={(e) => set({ axes: { ...spec.axes, y: { ...spec.axes.y, label: e.target.value } } })}
            />
          </Row>
          <Row>
            <NumField
              label={t('chart.config.yMin')}
              value={spec.axes.y.min}
              disabled={disabled}
              onCommit={(num) => set({ axes: { ...spec.axes, y: { ...spec.axes.y, min: num } } })}
            />
            <NumField
              label={t('chart.config.yMax')}
              value={spec.axes.y.max}
              disabled={disabled}
              onCommit={(num) => set({ axes: { ...spec.axes, y: { ...spec.axes.y, max: num } } })}
            />
          </Row>
        </>
      ) : null}
      {spec.kind === 'progress' ? (
        <Row>
          <NumField
            label={t('chart.config.progressMax')}
            value={spec.axes.y.max ?? 100}
            disabled={disabled}
            min={1}
            onCommit={(num) => set({ axes: { ...spec.axes, y: { ...spec.axes.y, max: num } } })}
          />
        </Row>
      ) : null}
      <SubLabel>{t('chart.config.legend')}</SubLabel>
      <Row>
        <Segmented
          label={t('chart.config.legend')}
          value={spec.legend.visible ? 'on' : 'off'}
          options={[
            { value: 'off', label: t('chart.config.legendOff') },
            { value: 'on', label: t('chart.config.legendOn') },
          ]}
          onChange={(next) => set({ legend: { ...spec.legend, visible: next === 'on' } })}
        />
        <SelectField
          label={t('chart.config.legendAt')}
          value={spec.legend.position}
          options={[
            { value: 'top', label: t('chart.config.posTop') },
            { value: 'bottom', label: t('chart.config.posBottom') },
            { value: 'left', label: t('chart.config.posLeft') },
            { value: 'right', label: t('chart.config.posRight') },
          ]}
          onCommit={(next) => set({ legend: { ...spec.legend, position: next as ChartSpec['legend']['position'] } })}
        />
      </Row>
      <SubLabel>{t('chart.config.format')}</SubLabel>
      <Row>
        <NumField
          label={t('chart.config.decimals')}
          value={spec.format.decimals ?? 0}
          min={0}
          max={6}
          disabled={disabled}
          onCommit={(num) => set({ format: { ...spec.format, decimals: Math.round(num) } })}
        />
        <input
          className="h-[26px] min-w-0 flex-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none"
          placeholder={t('chart.config.unit')}
          value={spec.format.unit ?? ''}
          disabled={disabled}
          onChange={(e) => set({ format: { ...spec.format, unit: e.target.value } })}
        />
      </Row>
      <Row>
        <input
          className="h-[26px] min-w-0 flex-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none"
          placeholder={t('chart.config.prefix')}
          value={spec.format.prefix ?? ''}
          disabled={disabled}
          onChange={(e) => set({ format: { ...spec.format, prefix: e.target.value } })}
        />
        <input
          className="h-[26px] min-w-0 flex-1 rounded-[5px] bg-[var(--bg-field)] px-2 text-[11px] text-[var(--text)] outline-none"
          placeholder={t('chart.config.suffix')}
          value={spec.format.suffix ?? ''}
          disabled={disabled}
          onChange={(e) => set({ format: { ...spec.format, suffix: e.target.value } })}
        />
      </Row>
      <Row>
        <Segmented
          label={t('chart.config.compact')}
          value={spec.format.compact ? 'on' : 'off'}
          options={[
            { value: 'off', label: t('chart.config.compactOff') },
            { value: 'on', label: '10k' },
          ]}
          onChange={(next) => set({ format: { ...spec.format, compact: next === 'on' } })}
        />
        <Segmented
          label={t('chart.config.separator')}
          value={spec.format.thousandsSeparator ? 'on' : 'off'}
          options={[
            { value: 'off', label: t('chart.config.compactOff') },
            { value: 'on', label: '12,345' },
          ]}
          onChange={(next) => set({ format: { ...spec.format, thousandsSeparator: next === 'on' } })}
        />
      </Row>
      <Row>
        <Segmented
          label={t('chart.config.showValues')}
          value={spec.style.showValues ? 'on' : 'off'}
          options={[
            { value: 'off', label: t('chart.config.legendOff') },
            { value: 'on', label: t('chart.config.legendOn') },
          ]}
          onChange={(next) => set({ style: { ...spec.style, showValues: next === 'on' } })}
        />
      </Row>
    </div>
  );
}
