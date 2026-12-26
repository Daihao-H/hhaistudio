/**
 * The row of one-click inserts beside "要读的文字": tone directions, pauses, and fillers. A click puts its snippet at the
 * caret (replacing a selection, as typing would), leaves the caret right after it, and gives the box focus back — so
 * several clicks in a row need no trip to the mouse in between.
 *
 * The snippets themselves are in lib/voice-inserts; this file is only how they are drawn and put in.
 */
import React from 'react';
import { Droplet, Flame, Frown, Heart, Hourglass, MessageCircle, Moon, Pause, Radio, Smile, Timer, Zap } from 'lucide-react';
import { useT } from '@/i18n';
import { FILLER_PRESETS, PAUSE_PRESETS, TONE_PRESETS, type InsertIcon, type InsertPreset } from '@/lib/voice-inserts';

const ICONS: Record<InsertIcon, typeof Smile> = {
  smile: Smile,
  serious: Frown,
  gentle: Heart,
  rushed: Zap,
  low: Moon,
  ardent: Flame,
  cry: Droplet,
  narration: Radio,
  pauseShort: Pause,
  pauseMid: Timer,
  pauseLong: Hourglass,
  filler: MessageCircle,
};

/** Put `text` where the caret is in `el`, and say what the box now holds. */
export function insertAtCaret(
  el: HTMLTextAreaElement | HTMLInputElement | null, value: string, text: string,
): { next: string; caret: number } {
  const start = el && el.selectionStart !== null ? el.selectionStart : value.length;
  const end = el && el.selectionEnd !== null ? el.selectionEnd : value.length;
  const next = value.slice(0, start) + text + value.slice(end);
  return { next, caret: start + text.length };
}

const GROUP = 'flex flex-wrap items-center gap-0.5';

function Cluster({ label, items, onPick }: { label: string; items: InsertPreset[]; onPick: (one: InsertPreset) => void }) {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{t(label)}</span>
      <div className={GROUP}>
        {items.map((one) => {
          const Icon = ICONS[one.icon];
          return (
            <button key={one.id} type="button" onClick={() => onPick(one)}
              data-voice-insert={one.id} aria-label={t(one.label)} title={t(one.label)}
              /* 窄抽屉里只有图标（24×24 仍是热区底线）；面板一宽就把词写出来——“愉悦/严肃/短停顿 0.3 秒”
                 这类词比图标好认，也不用先记图标含义 */
              className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center gap-1 rounded-[6px] px-0 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] @[420px]:px-1.5">
              <Icon size={12} className="shrink-0" />
              <span className="hidden text-[11px] leading-none @[420px]:inline">{t(one.label)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function InsertToolbar({ target, value, onChange, className = '' }: {
  /** the box a snippet goes into */
  target: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  value: string;
  onChange: (next: string) => void;
  className?: string;
}) {
  const t = useT();
  const pick = (one: InsertPreset) => {
    const el = target.current;
    const { next, caret } = insertAtCaret(el, value, one.text);
    onChange(next);
    /* after React has written the new value, the caret goes after the snippet and the box takes focus again */
    window.requestAnimationFrame(() => {
      const box = target.current;
      if (!box) return;
      box.focus();
      try { box.setSelectionRange(caret, caret); } catch { /* a box that cannot hold a selection is still focused */ }
    });
  };
  return (
    <div className={`flex flex-col gap-1 rounded-[8px] bg-[var(--bg-field)] px-2 py-1.5 ${className}`}
      role="toolbar" aria-label={t('audioWork.insert.label')}>
      <Cluster label="audioWork.insert.group.tone" items={TONE_PRESETS} onPick={pick} />
      <Cluster label="audioWork.insert.group.pause" items={PAUSE_PRESETS} onPick={pick} />
      <Cluster label="audioWork.insert.group.filler" items={FILLER_PRESETS} onPick={pick} />
    </div>
  );
}
