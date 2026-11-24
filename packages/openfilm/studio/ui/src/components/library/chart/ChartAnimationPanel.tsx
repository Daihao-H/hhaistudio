/** How the chart comes in: its kind of motion, its length and stagger, its easing — all frame-driven. */
import type { ChartSpec } from '@/lib/chart/types';
import { Row, SubLabel, NumField, Segmented } from '../../inspector-fields';
import { ChartAnimationPreview } from './ChartPreview';
import { useT } from '@/i18n';

export function ChartAnimationPanel({ spec, onChange, disabled }: { spec: ChartSpec; onChange: (next: ChartSpec) => void; disabled?: boolean }) {
  const t = useT();
  const setAnim = (over: Partial<ChartSpec['animation']>) => onChange({ ...spec, animation: { ...spec.animation, ...over } });
  return (
    <div className="flex flex-col gap-2">
      <ChartAnimationPreview spec={spec} w={220} h={140} />
      <SubLabel>{t('chart.anim.type')}</SubLabel>
      <Segmented
        label={t('chart.anim.type')}
        value={spec.animation.type}
        options={[
          { value: 'grow', label: t('chart.anim.grow') },
          { value: 'draw', label: t('chart.anim.draw') },
          { value: 'fade', label: t('chart.anim.fade') },
          { value: 'sequence', label: t('chart.anim.sequence') },
          { value: 'none', label: t('chart.anim.none') },
        ]}
        onChange={(next) => setAnim({ type: next as ChartSpec['animation']['type'] })}
      />
      <Row>
        <NumField
          label={t('chart.anim.duration')}
          word
          value={spec.animation.durationMs}
          unit="ms"
          min={100}
          max={10000}
          disabled={disabled}
          onCommit={(num) => setAnim({ durationMs: Math.round(num) })}
        />
        <NumField
          label={t('chart.anim.stagger')}
          word
          value={spec.animation.staggerMs}
          unit="ms"
          min={0}
          max={2000}
          disabled={disabled}
          onCommit={(num) => setAnim({ staggerMs: Math.round(num) })}
        />
      </Row>
      <Row>
        <NumField
          label={t('chart.anim.delay')}
          word
          value={spec.animation.delayMs}
          unit="ms"
          min={0}
          max={10000}
          disabled={disabled}
          onCommit={(num) => setAnim({ delayMs: Math.round(num) })}
        />
        <Segmented
          label={t('chart.anim.mode')}
          value={spec.animation.mode}
          options={[
            { value: 'together', label: t('chart.anim.together') },
            { value: 'sequence', label: t('chart.anim.byOne') },
          ]}
          onChange={(next) => setAnim({ mode: next as ChartSpec['animation']['mode'] })}
        />
      </Row>
      <Segmented
        label={t('chart.anim.easing')}
        value={spec.animation.easing}
        options={[
          { value: 'linear', label: t('chart.anim.linear') },
          { value: 'ease-out', label: t('chart.anim.easeOut') },
          { value: 'ease-in-out', label: t('chart.anim.easeInOut') },
          { value: 'spring', label: t('chart.anim.spring') },
        ]}
        onChange={(next) => setAnim({ easing: next as ChartSpec['animation']['easing'] })}
      />
    </div>
  );
}
