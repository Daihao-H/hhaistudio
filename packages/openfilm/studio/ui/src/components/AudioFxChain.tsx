import * as React from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { ClipEdit } from '@/lib/film-clip-edits';
import type { TimelineBlock } from '@/lib/timeline-layout';
import type { ParamSpec } from '@/lib/effects/model.ts';
import {
  AUDIO_FX_KINDS, EQ_BAND_TYPES, addAudioFx, addEqBand, audioFxEdit, audioFxParamsOf,
  moveAudioFx, removeAudioFx, removeEqBand, setAudioFxParam, setEqBandParam, type AudioFxKind,
} from '@/lib/effects/audio-fx.ts';
import { EffectParamControl } from './effects/EffectParamControl';
import { InspectorReadOnly } from './InspectorWorkspace';

const PARAM_SPECS = {
  compressor: [
    { key: 'thresholdDb', label: 'audioFx.thresholdDb', kind: 'number', min: -80, max: -0.1, step: 0.1, unit: 'dB', default: -18 },
    { key: 'ratio', label: 'audioFx.ratio', kind: 'number', min: 1, max: 20, step: 0.1, default: 4 },
    { key: 'attackMs', label: 'audioFx.attackMs', kind: 'number', min: 0.1, max: 2000, step: 1, unit: 'ms', default: 10 },
    { key: 'releaseMs', label: 'audioFx.releaseMs', kind: 'number', min: 1, max: 10000, step: 1, unit: 'ms', default: 250 },
    { key: 'kneeDb', label: 'audioFx.kneeDb', kind: 'number', min: 0, max: 24, step: 0.1, unit: 'dB', default: 6 },
    { key: 'makeupDb', label: 'audioFx.makeupDb', kind: 'number', min: 0, max: 24, step: 0.1, unit: 'dB', default: 0 },
  ],
  gate: [
    { key: 'thresholdDb', label: 'audioFx.thresholdDb', kind: 'number', min: -96, max: 0, step: 0.1, unit: 'dB', default: -50 },
    { key: 'attackMs', label: 'audioFx.attackMs', kind: 'number', min: 0.1, max: 2000, step: 1, unit: 'ms', default: 10 },
    { key: 'releaseMs', label: 'audioFx.releaseMs', kind: 'number', min: 1, max: 10000, step: 1, unit: 'ms', default: 250 },
  ],
  limiter: [
    { key: 'ceilingDb', label: 'audioFx.ceilingDb', kind: 'number', min: -30, max: 0, step: 0.1, unit: 'dB', default: -1 },
    { key: 'releaseMs', label: 'audioFx.releaseMs', kind: 'number', min: 1, max: 1000, step: 1, unit: 'ms', default: 60 },
  ],
} as const satisfies Record<Exclude<AudioFxKind, 'eq'>, readonly ParamSpec[]>;

const BAND_SPECS: readonly ParamSpec[] = [
  {
    key: 'type', label: 'audioFx.bandType', kind: 'enum', default: 'peaking',
    options: EQ_BAND_TYPES.map((type) => ({ value: type, label: `audioFx.bandTypes.${type}` })),
  },
  { key: 'freq', label: 'audioFx.freq', kind: 'number', min: 20, max: 20000, step: 1, unit: 'Hz', default: 1000 },
  { key: 'q', label: 'audioFx.q', kind: 'number', min: 0.1, max: 20, step: 0.01, default: 1 },
  { key: 'gainDb', label: 'audioFx.gainDb', kind: 'number', min: -24, max: 24, step: 0.1, unit: 'dB', default: 0 },
];

const ACTION = 'flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-30';
const ADD = 'flex min-h-6 items-center justify-center gap-1 rounded border border-[var(--border-strong)] px-1.5 py-1 text-[10px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:pointer-events-none disabled:opacity-30';

export function AudioFxChain({ block, commit, disabled: unavailable = false }: {
  block: TimelineBlock;
  commit: (edits: ClipEdit[]) => Promise<string | null>;
  disabled?: boolean;
}) {
  const t = useT();
  const locked = React.useContext(InspectorReadOnly);
  const chain = block.audioFx ?? [];
  const disabled = locked || unavailable || !block.loc;
  const loc = block.loc;
  const write = (next: typeof chain): void => {
    if (disabled || !loc) return;
    void commit(audioFxEdit(loc, next, chain));
  };

  return (
    <div className="flex flex-col gap-2" data-audio-fx-chain="">
      <div className="text-[11px] font-medium text-[var(--text)]">{t('audioFx.title')}</div>
      <p className="text-[10px] leading-[15px] text-[var(--text-muted)]">{t('audioFx.exportOnly')}</p>
      {!chain.length ? <p className="text-[11px] text-[var(--text-faint)]">{t('audioFx.empty')}</p> : null}
      {chain.map((item, index) => (
        <div key={`${item.type}-${index}`} data-audio-fx-kind={item.type}
          className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)]">
          <div className="flex h-7 items-center gap-1 px-1.5">
            <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text)]">
              {index + 1}. {t(`audioFx.types.${item.type}`)}
            </span>
            <button type="button" className={ACTION} disabled={disabled || index === 0}
              aria-label={`${t('audioFx.up')} ${index + 1}`} title={t('audioFx.up')}
              onClick={() => write(moveAudioFx(chain, index, index - 1))}>
              <ArrowUp size={11} />
            </button>
            <button type="button" className={ACTION} disabled={disabled || index === chain.length - 1}
              aria-label={`${t('audioFx.down')} ${index + 1}`} title={t('audioFx.down')}
              onClick={() => write(moveAudioFx(chain, index, index + 1))}>
              <ArrowDown size={11} />
            </button>
            <button type="button" className={ACTION} disabled={disabled}
              aria-label={`${t('audioFx.remove')} ${index + 1}`} title={t('audioFx.remove')}
              onClick={() => write(removeAudioFx(chain, index))}>
              <Trash2 size={11} />
            </button>
          </div>
          <div className="flex flex-col gap-1 border-t border-[var(--border)] px-2 py-1.5">
            {item.type === 'eq' ? (
              <>
                {item.params.bands.map((band, bandIndex) => (
                  <div key={bandIndex} data-audio-fx-band={bandIndex}
                    className="flex flex-col gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] p-1.5">
                    <div className="flex h-6 items-center gap-1">
                      <span className="min-w-0 flex-1 text-[10px] text-[var(--text-muted)]">EQ {bandIndex + 1}</span>
                      <button type="button" className={ACTION} disabled={disabled}
                        aria-label={`${t('audioFx.bandRemove')} ${bandIndex + 1}`} title={t('audioFx.bandRemove')}
                        onClick={() => write(removeEqBand(chain, index, bandIndex))}>
                        <X size={11} />
                      </button>
                    </div>
                    {BAND_SPECS.map((spec) => (
                      <EffectParamControl key={spec.key} spec={spec} value={band[spec.key as keyof typeof band] ?? spec.default}
                        disabled={disabled} onCommit={(value) => write(setEqBandParam(chain, index, bandIndex, spec.key, value))} />
                    ))}
                  </div>
                ))}
                <button type="button" className={ADD} disabled={disabled || item.params.bands.length >= 6}
                  onClick={() => write(addEqBand(chain, index))}>
                  <Plus size={10} />{t('audioFx.bandAdd')}
                </button>
              </>
            ) : PARAM_SPECS[item.type].map((spec) => (
              <EffectParamControl key={spec.key} spec={spec} value={audioFxParamsOf(item)[spec.key] ?? spec.default}
                disabled={disabled} onCommit={(value) => write(setAudioFxParam(chain, index, spec.key, value))} />
            ))}
          </div>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-1" data-audio-fx-add="">
        {AUDIO_FX_KINDS.map((kind) => (
          <button key={kind} type="button" className={ADD} disabled={disabled || chain.length >= 200}
            onClick={() => write(addAudioFx(chain, kind))}>
            <Plus size={10} />{t(`audioFx.types.${kind}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
