/**
 * Project-wide effect presets (E-11), on top of the effects chain: save the chain's current look by name, apply one
 * (merged into the chain, one undo step), rename or delete it. Presets live in the film itself, so they travel with the
 * project and close with it; they are not the clip's motion presets and never write a clip's `style`.
 */
import { BookmarkPlus, Pencil, Play, Trash2 } from 'lucide-react';
import * as React from 'react';
import { useT } from '@/i18n';
import { presetsCompatible } from '@/lib/effects/index.ts';
import { Tooltip } from '../Tooltip';
import type { FxPanelActions } from './EffectChainPanel';

const buttonClass = 'flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:text-[var(--text-muted)]';

export function EffectPresetRow({ loc, actions, disabled }: {
  loc: string;
  actions: FxPanelActions;
  disabled: boolean;
}) {
  const t = useT();
  const presets = actions.getPresets();
  const [selected, setSelected] = React.useState('');
  /* a name typed in place (no window.prompt: the desktop shell has none) */
  const [naming, setNaming] = React.useState<{ mode: 'save' | 'rename'; value: string } | null>(null);
  const chosen = presets.items.find((preset) => preset.id === selected) ?? presets.items[0];
  const compatible = presetsCompatible(presets.version);
  const canSave = !disabled && actions.getChain(loc).effects.length > 0;
  const canUse = !disabled && compatible && chosen != null;

  const submitName = () => {
    if (!naming) return;
    const name = naming.value.trim();
    if (name && naming.mode === 'save') actions.savePreset(loc, name);
    if (name && naming.mode === 'rename' && chosen && name !== chosen.name) actions.renamePreset(chosen.id, name);
    setNaming(null);
  };

  if (naming) {
    const label = t(naming.mode === 'save' ? 'effects.preset.savePrompt' : 'effects.preset.renamePrompt');
    return (
      <div data-effect-presets="" className="flex items-center gap-1">
        <form className="flex min-w-0 flex-1 items-center gap-1"
          onSubmit={(event) => { event.preventDefault(); submitName(); }}>
          <input autoFocus value={naming.value} aria-label={label} placeholder={label}
            onChange={(event) => setNaming({ ...naming, value: event.target.value })}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setNaming(null); } }}
            className="h-6 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-1 text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] ring-1 ring-[var(--border)] focus:ring-[var(--accent)]" />
          <button type="submit" className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('effects.preset.confirm')}</button>
          <button type="button" onClick={() => setNaming(null)} className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('effects.preset.cancel')}</button>
        </form>
      </div>
    );
  }

  return (
    <div data-effect-presets="" className="flex items-center gap-1">
      <span className="shrink-0 text-[11px] text-[var(--text-muted)]">{t('effects.preset.title')}</span>
      <select
        aria-label={t('effects.preset.title')}
        value={chosen?.id ?? ''}
        disabled={!presets.items.length}
        onChange={(event) => setSelected(event.target.value)}
        className="h-6 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-1 text-[11px] text-[var(--text)] outline-none ring-1 ring-[var(--border)] disabled:opacity-60"
      >
        {presets.items.length ? presets.items.map((preset) => (
          <option key={preset.id} value={preset.id}>{preset.name}</option>
        )) : <option value="">{t('effects.preset.none')}</option>}
      </select>
      <Tooltip label={canSave ? t('effects.preset.save') : t('effects.preset.emptyChain')}>
        <button type="button" aria-label={t('effects.preset.save')} disabled={!canSave}
          onClick={() => setNaming({ mode: 'save', value: '' })}
          className={buttonClass}><BookmarkPlus size={11} /></button>
      </Tooltip>
      <Tooltip label={compatible ? t('effects.preset.apply') : t('effects.preset.incompatible')}>
        <button type="button" aria-label={t('effects.preset.apply')} disabled={!canUse}
          onClick={() => { if (chosen) actions.applyPreset(loc, chosen.id); }}
          className={buttonClass}><Play size={11} /></button>
      </Tooltip>
      <Tooltip label={t('effects.preset.rename')}>
        <button type="button" aria-label={t('effects.preset.rename')} disabled={!canUse}
          onClick={() => { if (chosen) setNaming({ mode: 'rename', value: chosen.name }); }}
          className={buttonClass}><Pencil size={11} /></button>
      </Tooltip>
      <Tooltip label={t('effects.preset.delete')}>
        <button type="button" aria-label={t('effects.preset.delete')} disabled={!canUse}
          onClick={() => { if (chosen) actions.deletePreset(chosen.id); }}
          className={buttonClass}><Trash2 size={11} /></button>
      </Tooltip>
    </div>
  );
}
