/**
 * Settings › General › Curve colours (2026-12-21): the person's own colours for the keyframe curves a clip draws.
 *
 * One row per property — a colour well and its hex value — and one reset to the shipped palette. A change is written
 * straight to `lib/curve-colors`, whose store the timeline's overlays subscribe to, so a colour is seen on the clips
 * behind this dialog as it is picked.
 */
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import {
  CURVE_COLOR_KEYS, curveColorsChanged, resetCurveColors, useCurveColors, writeCurveColor, type CurveColorKey,
} from '@/lib/curve-colors';
import { SettingsButton, SettingsGroup, SettingsItem } from './ui';

/** The settings word for each property (its channel name, as the clip menu writes it). */
const LABEL: Record<CurveColorKey, string> = {
  opacity: 'timeline.curve.opacity',
  gainDb: 'timeline.curve.volume',
  balance: 'timeline.curve.pan',
  timeRemap: 'timeline.curve.timeRemap',
  'translate.x': 'timeline.curve.positionX',
  'translate.y': 'timeline.curve.positionY',
  scale: 'timeline.curve.scale',
  rotate: 'timeline.curve.rotate',
};

/** One colour well: the system picker plus the hex it holds, so a colour can also be typed in. */
function ColorWell({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  const id = `curve-color-${label.replace(/\s+/g, '-').toLowerCase()}`;
  /* the hex field is typed in, so it keeps its own text while the person is halfway through one: a value that is not a
     colour yet is not written, and the field goes back to the stored colour when the typing ends */
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const take = (text: string): void => {
    if (/^#[0-9a-f]{6}$/i.test(text)) onChange(text);
  };
  const settle = (text: string): void => {
    if (/^#[0-9a-f]{6}$/i.test(text)) onChange(text); else setDraft(value);
  };
  return (
    <div className="flex items-center gap-2">
      <input
        id={id}
        type="color"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-9 cursor-pointer rounded-[6px] border border-[var(--border)] bg-transparent p-0.5"
      />
      <input
        aria-label={`${label} hex`}
        value={draft}
        onChange={(e) => { setDraft(e.target.value); take(e.target.value); }}
        onBlur={(e) => settle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') settle(draft); }}
        spellCheck={false}
        className="h-7 w-[92px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-2 font-mono text-[12px] text-[var(--text)] outline-none focus:border-[var(--text-muted)]"
      />
    </div>
  );
}

export function CurveColorsGroup() {
  const t = useT();
  const colors = useCurveColors();
  const changed = curveColorsChanged(colors);
  return (
    <SettingsGroup
      title={t('settings.curves.group')}
      footnote={t('settings.curves.hint')}
    >
      {CURVE_COLOR_KEYS.map((key) => (
        <SettingsItem
          key={key}
          title={t(LABEL[key])}
          control={<ColorWell label={t(LABEL[key])} value={colors[key]} onChange={(color) => writeCurveColor(key, color)} />}
        />
      ))}
      <SettingsItem
        title={t('settings.curves.reset')}
        description={t('settings.curves.resetHint')}
        control={(
          <SettingsButton
            disabled={!changed}
            onClick={() => resetCurveColors()}
            title={changed ? undefined : t('settings.curves.resetIdle')}
          >
            {t('settings.curves.reset')}
          </SettingsButton>
        )}
      />
    </SettingsGroup>
  );
}
