/**
 * A clip's animation (lib/clip-presets): how it comes in, goes out and moves while it shows, one of the library's
 * motions in each. In, Out and Loop, a dot on each that has one; a square card for every motion of the one shown, drawn
 * on the clip's own picture in the middle of its move and playing it under the pointer, None first and the one on lit;
 * then how long the one on takes (In and Out together fit in the clip).
 */
import * as React from 'react';
import { Ban, Diamond, Power } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { nameOf, useLibraryIndex, type LibraryItem } from '@/lib/library';
import { cardBody, clipMotions, PRESET_SLOTS, type Preset, type PresetSlot } from '@/lib/clip-presets';
import { NumField, Section, Segmented, SliderField } from './inspector-fields';
import { channelValueAt, motionChannels, type ChannelClip, type KeyframeChannel } from '@/lib/keyframe-model';
import { setKeyframeSelection } from '@/lib/keyframe-selection';

export interface ClipMotionHost {
  /** the clip's picture for the cards (null: none to show) */
  picture: string | null;
  /** it fills its card (a video's, a picture's), else it sits in it (a page's, a sticker's) */
  cover: boolean;
  /** what it has on in each slot */
  on: Partial<Record<PresetSlot, { name: string; secs: number }>>;
  /** the clip's length, in seconds */
  lengthSecs: number;
  /** a motion put in a slot, at its time (null: the slot's taken off) */
  put: (slot: PresetSlot, preset: Preset | null) => void;
  /** Unified transform keyframes: the clip, its root @keyframes, the playhead's clip second and film location. */
  clip: ChannelClip;
  keyframes?: Record<string, string>;
  timeSecs: number;
  loc: string;
  commitKeyframe: (channel: KeyframeChannel) => void;
}

/* the slot shown last, shown again for the next clip */
let lastSlot: PresetSlot = 'in';
/* how far into its move a card stands still: an in mostly in, an out starting to go */
const POSE: Record<PresetSlot, number> = { in: 0.45, out: 0.55, loop: 0.25 };
/* a card is a small part of the stage: its blurs a little more than in proportion, to be seen */
const CARD_BLUR = 0.15;
const round1 = (n: number) => Math.round(n * 10) / 10;

const TRANSFORM_FIELDS = [
  { key: 'translate.x', label: 'X', min: -10_000, max: 10_000, unit: 'px', fallback: 0 },
  { key: 'translate.y', label: 'Y', min: -10_000, max: 10_000, unit: 'px', fallback: 0 },
  { key: 'scale', label: 'Scale', min: 0, max: 10, unit: '', fallback: 1 },
  { key: 'rotate', label: 'Rotate', min: -3600, max: 3600, unit: 'deg', fallback: 0 },
  { key: 'opacity', label: 'Opacity', min: 0, max: 1, unit: '', fallback: 1 },
] as const;

export function ClipMotionSection({ host }: { host: ClipMotionHost }) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex();
  const [slot, setSlotState] = React.useState<PresetSlot>(lastSlot);
  const setSlot = (next: PresetSlot) => { lastSlot = next; setSlotState(next); };
  const items = clipMotions(index?.items ?? [], slot);
  const now = host.on[slot];
  const nowItem = now ? items.find((i) => i.motion?.[slot]?.name === now.name) ?? null : null;
  /* In and Out share the clip: each may take what the other leaves; a loop is one round */
  const other = slot === 'in' ? host.on.out?.secs ?? 0 : slot === 'out' ? host.on.in?.secs ?? 0 : 0;
  const room = slot === 'loop' ? 10 : Math.max(0.1, round1(host.lengthSecs - other));
  const pick = (item: LibraryItem | null) => {
    const preset = item?.motion?.[slot];
    if (!preset) { if (now) host.put(slot, null); return; }
    host.put(slot, { ...preset, secs: slot === 'loop' ? preset.secs : Math.min(preset.secs, room) });
  };
  const keyframes = items.map((i) => {
    const p = i.motion![slot]!;
    return `@keyframes card-${p.name} { ${cardBody(p.body, CARD_BLUR)} }`;
  }).join('\n');
  const transformChannels = motionChannels(host.clip, host.keyframes);
  const transformChannel = (key: string) => transformChannels.find((channel) => channel.key === key) ?? null;
  const writeTransform = (field: typeof TRANSFORM_FIELDS[number], value: number): void => {
    const found = transformChannel(field.key);
    const at = Math.max(0, host.timeSecs);
    const points = (found?.points ?? []).filter((point) => Math.abs(point.at - at) > 0.001);
    points.push({ at, value });
    points.sort((a, b) => a.at - b.at);
    const channel: KeyframeChannel = found ?? {
      clipId: host.clip.id ?? '', kind: 'transform', key: field.key, label: field.label,
      min: field.min, max: field.max, unit: field.unit, clock: 'clip', points: [],
    };
    host.commitKeyframe({ ...channel, points });
    setKeyframeSelection({ loc: host.loc, clipId: host.clip.id ?? '', key: field.key, at });
  };
  return (
    <Section id="motion" title={t('clipMotion.title')}>
      <Segmented
        label={t('clipMotion.title')}
        value={slot}
        options={PRESET_SLOTS.map((s) => ({
          value: s,
          label: (
            <span data-motion-slot={s} className="inline-flex items-center gap-1">
              {t(`clipMotion.${s}`)}
              {host.on[s] ? <span className="h-1 w-1 rounded-full bg-[var(--accent)]" /> : null}
            </span>
          ),
        }))}
        onChange={(v) => setSlot(v as PresetSlot)}
      />
      <style>{keyframes}</style>
      <div className="grid grid-cols-4 gap-x-1.5 gap-y-2">
        <button type="button" data-motion-card="" onClick={() => pick(null)} className="min-w-0 text-left">
          <span className={`grid aspect-square place-items-center rounded-[6px] bg-[var(--bg-field)] text-[var(--text-faint)] ${ring(!now)}`}><Ban size={16} /></span>
          <span className={label(!now)}>{t('clipMotion.none')}</span>
        </button>
        {items.map((item) => (
          <Card key={item.id} item={item} preset={item.motion![slot]!} slot={slot} host={host} lit={nowItem?.id === item.id}
            name={nameOf(item.name, lang)} onPick={() => pick(item)} />
        ))}
      </div>
      {now && nowItem ? (
        <SliderField
          label={t('clipMotion.time')}
          value={round1(now.secs)}
          min={0.1}
          max={Math.max(room, round1(now.secs))}
          step={0.1}
          neutral={Math.min(nowItem.motion![slot]!.secs, room)}
          unit="s"
          onCommit={(n) => { if (n !== round1(now.secs)) host.put(slot, { ...nowItem.motion![slot]!, secs: Math.max(0.1, n) }); }}
        />
      ) : null}
      <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
        <div className="mb-1 text-[10px] font-medium text-[var(--text-muted)]">{t('clipMotion.transformKeyframes')}</div>
        <div className="flex flex-col gap-1">
          {TRANSFORM_FIELDS.map((field) => {
            const channel = transformChannel(field.key);
            const value = channel ? channelValueAt(channel, host.timeSecs, host.clip) : field.fallback;
            const near = Boolean(channel?.points.some((point) => Math.abs(point.at - host.timeSecs) <= 0.001));
            return (
              <div key={field.key} className="flex items-center gap-1" data-transform-keyframe={field.key}>
                <div className="min-w-0 flex-1"><NumField label={field.label} value={value} min={field.min} max={field.max} step={field.key === 'opacity' ? 0.01 : 0.1} unit={field.unit}
                  onCommit={(next) => writeTransform(field, next)} /></div>
                {channel ? (
                  <button type="button" data-transform-switch={channel.enabled === false ? 'off' : 'on'} aria-pressed={channel.enabled !== false}
                    aria-label={t(channel.enabled === false ? 'timeline.keyframe.enable' : 'timeline.keyframe.disable')}
                    title={t(channel.enabled === false ? 'timeline.keyframe.enable' : 'timeline.keyframe.disable')}
                    onClick={() => host.commitKeyframe({ ...channel, enabled: channel.enabled === false })}
                    className={`flex h-[18px] w-[15px] shrink-0 items-center justify-center rounded ${
                      channel.enabled === false ? 'text-[var(--text-faint)]' : 'text-[var(--accent)]'}`}>
                    <Power size={9} />
                  </button>
                ) : null}
                <button type="button" aria-label={t(near ? 'effects.keyframe.remove' : 'effects.keyframe.add')} title={t(near ? 'effects.keyframe.remove' : 'effects.keyframe.add')}
                  onClick={() => {
                    if (!channel) { writeTransform(field, value); return; }
                    const points = near ? channel.points.filter((point) => Math.abs(point.at - host.timeSecs) > 0.001) : [...channel.points, { at: host.timeSecs, value }];
                    points.sort((a, b) => a.at - b.at);
                    host.commitKeyframe({ ...channel, points });
                    setKeyframeSelection({ loc: host.loc, clipId: host.clip.id ?? '', key: field.key, ...(near ? {} : { at: host.timeSecs }) });
                  }}
                  className={`flex h-[18px] w-[15px] shrink-0 items-center justify-center rounded ${near ? 'text-[var(--accent)]' : 'text-[var(--text-faint)]'}`}>
                  <Diamond size={9} fill={near ? 'currentColor' : 'none'} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

const ring = (lit: boolean) => (lit ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-[var(--border)] hover:ring-[var(--text-faint)]');
const label = (lit: boolean) => `mt-1 block truncate text-center text-[10.5px] ${lit ? 'font-medium text-[var(--accent)]' : 'text-[var(--text-muted)]'}`;

/** One motion's card: the clip's picture standing in the middle of the move, playing it from the start under the pointer. */
function Card({ item, preset, slot, host, lit, name, onPick }: {
  item: LibraryItem; preset: Preset; slot: PresetSlot; host: ClipMotionHost; lit: boolean; name: string; onPick: () => void;
}) {
  const [hover, setHover] = React.useState(false);
  /* an in or an out played again and again, a moment between */
  const [round, setRound] = React.useState(0);
  React.useEffect(() => {
    if (!hover || slot === 'loop') return undefined;
    const id = window.setInterval(() => setRound((r) => r + 1), preset.secs * 1000 + 700);
    return () => window.clearInterval(id);
  }, [hover, slot, preset.secs]);
  const name_ = `card-${preset.name}`;
  const animation = hover
    ? `${name_} ${preset.secs}s ${preset.ease} 0s ${slot === 'loop' ? 'infinite' : '1'} normal both running`
    : `${name_} ${preset.secs}s ${preset.ease} ${-POSE[slot] * preset.secs}s 1 normal both paused`;
  return (
    <button type="button" data-motion-card={item.id} title={name} onClick={onPick} className="min-w-0 text-left"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => { setHover(false); setRound(0); }}>
      <span className={`relative block aspect-square overflow-hidden rounded-[6px] bg-[var(--bg-field)] ${ring(lit)}`}>
        {host.picture ? (
          <span key={round} className="absolute inset-0 bg-center bg-no-repeat"
            style={{ backgroundImage: `url(${JSON.stringify(host.picture)})`, backgroundSize: host.cover ? 'cover' : 'contain', animation }} />
        ) : (
          /* nothing to show: a plain card moves */
          <span key={round} className="absolute inset-[22%] rounded-[4px] bg-[var(--text-faint)]" style={{ animation }} />
        )}
      </span>
      <span className={label(lit)}>{name}</span>
    </button>
  );
}
