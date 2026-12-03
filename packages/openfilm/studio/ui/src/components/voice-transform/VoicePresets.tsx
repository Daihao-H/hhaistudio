/**
 * 预设栏：工程级的「一种做法 + 它的参数」（studio/server/voice-transform.mjs 的 presets，存工程里的
 * .film/voice-presets.json）。台词不是配方，所以预设里没有台词。
 *
 * 选一条就把做法与参数填进参数区；「存为预设」把当前这套存下来；选中的那条可以删掉。
 * 预设跟着工程走：换一个工程，换的就是另一个工程的那一套。
 */
import * as React from 'react';
import { CardButton } from '../Card';
import { useT } from '@/i18n';
import type { VoiceTransformPreset } from '@/api';

export function VoicePresets({ presets, selected, onPick, onSave, onDelete, busy }: {
  /** 工程里的那些预设 */
  presets: readonly VoiceTransformPreset[];
  /** 选中的那条（空串是没选） */
  selected: string;
  /** 选了哪一条（空串 = 不套预设） */
  onPick: (id: string) => void;
  /** 存一条（名字由人起） */
  onSave: (name: string) => void;
  /** 删掉一条 */
  onDelete: (id: string) => void;
  /** 跑着的时候不动它 */
  busy: boolean;
}) {
  const t = useT();
  const [name, setName] = React.useState('');
  const picked = presets.find((one) => one.id === selected) ?? null;

  return (
    <div className="mt-3">
      <div className="text-[11.5px] text-[var(--text-faint)]">{t('voiceTransform.presets')}</div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <select
          value={selected}
          disabled={busy}
          onChange={(e) => onPick(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
        >
          <option value="">{presets.length ? t('voiceTransform.presetNone') : t('voiceTransform.presetEmpty')}</option>
          {presets.map((one) => (
            <option key={one.id} value={one.id}>{one.name} · {t(`voiceTransform.${one.ability}`)}</option>
          ))}
        </select>
        <CardButton disabled={busy || !picked} onClick={() => { if (picked) onDelete(picked.id); }}>{t('voiceTransform.presetDelete')}</CardButton>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <input
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('voiceTransform.presetName')}
          className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
        />
        <CardButton disabled={busy || !name.trim()} onClick={() => { onSave(name.trim()); setName(''); }}>
          {t('voiceTransform.presetSave')}
        </CardButton>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.presetHint')}</p>
    </div>
  );
}
