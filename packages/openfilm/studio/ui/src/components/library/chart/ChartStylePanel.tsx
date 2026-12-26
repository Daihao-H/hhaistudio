/** The chart's look: its palette, its background and border, and the shapes its kind draws with. */
import type { ChartSpec } from '@/lib/chart/types';
import { PALETTE_PRESETS, withPalette } from '@/lib/chart/palette';
import { NumField, Row, SubLabel, Segmented, ColorField } from '../../inspector-fields';
import { useT } from '@/i18n';

export function ChartStylePanel({ spec, onChange, disabled }: { spec: ChartSpec; onChange: (next: ChartSpec) => void; disabled?: boolean }) {
  const t = useT();
  const setStyle = (over: Partial<ChartSpec['style']>) => onChange({ ...spec, style: { ...spec.style, ...over } });
  const kind = spec.kind;
  return (
    <div className="flex flex-col gap-2">
      <SubLabel>{t('chart.style.palette')}</SubLabel>
      <div className="flex flex-wrap gap-1.5">
        {PALETTE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            title={t(`chart.palette.${preset.id}`)}
            onClick={() => onChange(withPalette(spec, preset.colors))}
            className={`flex h-6 w-[72px] items-center gap-px overflow-hidden rounded-[6px] border p-1 transition ${JSON.stringify(spec.style.palette.slice(0, 6)) === JSON.stringify(preset.colors) ? 'border-[var(--accent)]' : 'border-[var(--border)] hover:border-[var(--text-muted)]'}`}
          >
            {preset.colors.map((c) => <span key={c} className="h-full min-w-0 flex-1 rounded-[6px]" style={{ background: c }} />)}
          </button>
        ))}
      </div>
      <Row>
        <ColorField
          label={t('chart.style.textColor')}
          value={spec.style.textColor || '#ffffff'}
          onCommit={(next) => setStyle({ textColor: next })}
        />
      </Row>
      <SubLabel>{t('chart.style.background')}</SubLabel>
      <Row>
        <Segmented
          label={t('chart.style.background')}
          value={spec.style.background.transparent ? 'transparent' : 'color'}
          options={[
            { value: 'transparent', label: t('chart.style.transparent') },
            { value: 'color', label: t('chart.style.colored') },
          ]}
          onChange={(next) => setStyle({ background: { ...spec.style.background, transparent: next === 'transparent' } })}
        />
      </Row>
      {!spec.style.background.transparent ? (
        <Row>
          <ColorField
            label={t('chart.style.bgColor')}
            value={spec.style.background.color || '#0f172a'}
            onCommit={(next) => setStyle({ background: { ...spec.style.background, color: next } })}
          />
          <NumField
            label={t('chart.style.bgOpacity')}
            value={Math.round((spec.style.background.opacity ?? 1) * 100)}
            unit="%"
            min={0}
            max={100}
            disabled={disabled}
            onCommit={(num) => setStyle({ background: { ...spec.style.background, opacity: Math.max(0, Math.min(1, num / 100)) } })}
          />
        </Row>
      ) : null}
      <Row>
        <NumField
          label={t('chart.style.radius')}
          value={spec.style.cornerRadius ?? 0}
          min={0}
          max={40}
          disabled={disabled}
          onCommit={(num) => setStyle({ cornerRadius: num })}
        />
        <Segmented
          label={t('chart.style.border')}
          value={spec.style.border?.visible ? 'on' : 'off'}
          options={[
            { value: 'off', label: t('chart.config.legendOff') },
            { value: 'on', label: t('chart.config.legendOn') },
          ]}
          onChange={(next) => setStyle({ border: { visible: next === 'on', color: spec.style.border?.color ?? '#ffffff', width: spec.style.border?.width ?? 1 } })}
        />
      </Row>
      {spec.style.border?.visible ? (
        <Row>
          <ColorField
            label={t('chart.style.borderColor')}
            value={spec.style.border?.color ?? '#ffffff'}
            onCommit={(next) => setStyle({ border: { ...(spec.style.border ?? { visible: true, width: 1 }), visible: true, color: next } })}
          />
          <NumField
            label={t('chart.style.borderWidth')}
            value={spec.style.border?.width ?? 1}
            min={0}
            max={40}
            disabled={disabled}
            onCommit={(num) => setStyle({ border: { ...(spec.style.border ?? { visible: true, color: '#ffffff' }), visible: true, width: num } })}
          />
        </Row>
      ) : null}
      {kind === 'donut' ? (
        <Row>
          <NumField
            label={t('chart.style.inner')}
            value={Math.round((spec.style.innerRadius ?? 0.62) * 100)}
            unit="%"
            min={0}
            max={95}
            disabled={disabled}
            onCommit={(num) => setStyle({ innerRadius: Math.max(0, Math.min(0.95, num / 100)) })}
          />
          <NumField
            label={t('chart.style.outer')}
            value={Math.round((spec.style.outerRadius ?? 0.95) * 100)}
            unit="%"
            min={10}
            max={100}
            disabled={disabled}
            onCommit={(num) => setStyle({ outerRadius: Math.max(0.1, Math.min(1, num / 100)) })}
          />
        </Row>
      ) : null}
      {kind === 'bar' || kind === 'bar-horizontal' ? (
        <Row>
          <NumField
            label={t('chart.style.gap')}
            value={Math.round((spec.style.barGap ?? 0.25) * 100)}
            unit="%"
            min={0}
            max={100}
            disabled={disabled}
            onCommit={(num) => setStyle({ barGap: Math.max(0, Math.min(1, num / 100)) })}
          />
        </Row>
      ) : null}
      {kind === 'line' ? (
        <Row>
          <NumField
            label={t('chart.style.lineWidth')}
            value={spec.style.lineWidth ?? 2.5}
            min={0.5}
            max={20}
            disabled={disabled}
            onCommit={(num) => setStyle({ lineWidth: num })}
          />
          <NumField
            label={t('chart.style.pointRadius')}
            value={spec.style.pointRadius ?? 3.5}
            min={0}
            max={20}
            disabled={disabled}
            onCommit={(num) => setStyle({ pointRadius: num })}
          />
        </Row>
      ) : null}
      {kind === 'counter' ? (
        <Row>
          <NumField
            label={t('chart.style.startValue')}
            value={spec.style.startValue ?? 0}
            disabled={disabled}
            onCommit={(num) => setStyle({ startValue: num })}
          />
        </Row>
      ) : null}
    </div>
  );
}
