/** 骨架类型：P0 只有人形 52 骨；通用骨架保留按钮并标「内测」，不可选。 */
import { useT } from '@/i18n';

export function RigModePicker({ mode, disabled = false, onChange }: {
  mode: 'human' | 'generic';
  disabled?: boolean;
  onChange: (mode: 'human' | 'generic') => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1.5" data-model3d-rig-mode={mode}>
      <span className="text-[11.5px] text-[var(--text-muted)]">{t('model3d.rigMode.title')}</span>
      <div className="flex gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange('human')}
          aria-pressed={mode === 'human'}
          className={`h-[24px] rounded-md px-2 text-[11.5px] transition ${
            mode === 'human' ? 'bg-[var(--primary)] text-[var(--on-primary)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
          } disabled:opacity-50`}
        >
          {t('model3d.rigMode.human')}
        </button>
        <button
          type="button"
          disabled
          title={t('model3d.rigMode.beta')}
          aria-pressed={mode === 'generic'}
          className="flex h-[24px] items-center gap-1 rounded-md bg-[var(--bg-field)] px-2 text-[11.5px] text-[var(--text-faint)] opacity-60"
        >
          {t('model3d.rigMode.generic')}
          <span className="rounded bg-[var(--bg-hover)] px-1 text-[9.5px]">{t('model3d.rigMode.beta')}</span>
        </button>
      </div>
    </div>
  );
}
