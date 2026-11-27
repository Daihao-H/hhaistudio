/**
 * The effect chain's `+`. Since E-08 it no longer lists effects itself: it is the trigger of the effect catalogue
 * (`EffectCatalogPanel`), which searches, groups and drags — one place that answers "what can be added", instead of a
 * short menu here and a panel there.
 *
 * The words stay on the button at every width: once the timeline carries no FX hint, this is one of the two places that
 * has to say what the section is for (the other is the row at the foot of the stack). A narrow inspector clips them with
 * `truncate` rather than hiding them.
 *
 * It draws the button only. The catalogue's `Popover` wraps it and toggles it on click (a second click handler here
 * would fight the wrapper's), so `open` is passed down for `aria-expanded` alone.
 */
import { Plus } from 'lucide-react';
import { useT } from '@/i18n';

export function EffectAddMenu({ open, disabled = false }: { open: boolean; disabled?: boolean }) {
  const t = useT();
  return (
    <button type="button" data-fx-catalog-trigger="" aria-haspopup="dialog" aria-expanded={open}
      aria-label={t('effects.add.label')} title={t('effects.catalog.title')} disabled={disabled}
      className="flex h-5 items-center gap-0.5 rounded-[4px] px-1 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40">
      <Plus size={11} />
      <span className="truncate">{t('effects.add.label')}</span>
    </button>
  );
}
